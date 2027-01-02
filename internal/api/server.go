package api

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"path"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/imagecache"
	"github.com/alrayyes/forge-dashboard/internal/imageproxy"
	"github.com/alrayyes/forge-dashboard/internal/memstats"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/alrayyes/forge-dashboard/internal/ratelimit"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

//go:embed all:static
var staticFiles embed.FS

// Deps is everything NewMux needs — passed as one struct rather than a
// long parameter list, since it's grown one dependency per feature slice
// (auth, then settings) and reads better named than positional.
type Deps struct {
	// APIStats counts the forge requests every client makes (#2008). Nil counts
	// nothing and serves an empty list.
	APIStats *apistats.Counters

	// ClosedIssues is the issues closed in the last 90 days, which the polls
	// fill (#7419). Nil serves an empty list.
	ClosedIssues *dashboard.ClosedIssues
	// ClosedPullRequests is the same for pull requests, which webhook
	// deliveries feed too.
	ClosedPullRequests *dashboard.ClosedPullRequests
	// Approvals takes what webhook deliveries say about runs that may need
	// approving. Nil notifies nobody.
	Approvals dashboard.ApprovalRecorder
	// ScheduledRuns takes the scheduled runs webhook deliveries report, so a
	// new failure can be told. Nil records them in the SettingsStore only.
	ScheduledRuns dashboard.ScheduledRunRecorder

	// RunnerWatch remembers which runners the last reads saw offline. Nil gets
	// a fresh one when the mux is built.
	RunnerWatch *dashboard.RunnerWatch

	// MirrorReads keeps what the forge last said of push mirrors. Nil gets a
	// fresh one when the mux is built.
	MirrorReads *MirrorReads
	// NoticeReads keeps what Forgejo last said of the unread notifications. Nil
	// gets a fresh one.
	NoticeReads *NoticeReads
	// ReportDelivered wakes the WaitingWatch for a delivery about a private
	// vulnerability report. Nil wakes nothing.
	ReportDelivered chan struct{}

	// Version is the release tag this binary was built from ("dev" for a
	// build outside the release pipeline) — see cmd/forge-dashboard's own
	// version var for how it's set.
	Version string

	// StartedAt is when this process started. The dashboard reports
	// RecentlyStarted for a few minutes after it, so a page can tell a forge
	// that failed because the first refresh is still running from a real
	// outage. Zero means unknown, and never counts as recent.
	StartedAt time.Time

	AuthService *auth.Service
	AuthStore   *auth.Store

	// AuthLimiter is the allowance per client address in front of the sign-in
	// and registration endpoints. Nil leaves them unlimited.
	AuthLimiter *ratelimit.Limiter
	// TrustedProxies are the reverse proxies whose X-Forwarded-For is believed
	// when AuthLimiter picks the address a request counts against.
	TrustedProxies []netip.Prefix
	// ClientReportLimiter is the allowance per client address for exception
	// reports from the page (#8174). Nil gets a small default when the mux is
	// built, since a page stuck in an error loop is the case it is for.
	ClientReportLimiter *ratelimit.Limiter
	// SetupCodeLimiter is the allowance per client address for setup codes. Nil
	// gets SetupCodeTries when the mux is built: it is never unlimited.
	SetupCodeLimiter *ratelimit.Limiter
	// SetupHoldLimiter is the allowance per client address for new holds on
	// setup. Nil gets SetupHoldTries when the mux is built.
	SetupHoldLimiter *ratelimit.Limiter
	// SetupDialAllow says which addresses a forge may be at while the board has
	// no owner. Nil allows public ones only; only tests set it.
	SetupDialAllow func(net.IP) bool

	SettingsStore *settings.Store

	// ForgejoOAuth links a Forgejo account with OAuth (#3951). It has no
	// client of its own: the owner names one. Nil leaves the connection routes
	// answering 400.
	ForgejoOAuth *oauth.Forgejo

	// GitHubOAuth links a GitHub account through the GitHub App's user flow
	// (#3951). Nil, or one with no client id and secret, leaves the connection
	// routes answering 400.
	GitHubOAuth *oauth.GitHub

	// ImageProxies replaces, by forge, the proxy built from a forge's fixed
	// image hosts. Only tests set it, to reach a local server.
	ImageProxies map[string]*imageproxy.Proxy
	// ImageOrigins replaces, by forge, the scheme and host of its signed
	// attachment prefix. Only tests set it.
	ImageOrigins map[string]string
	// FederatedAvatars replaces the federated avatar hosts and their proxy.
	// Only tests set it.
	FederatedAvatars *FederatedAvatars
	// FederatedAvatarsOff keeps the server off those hosts (#5058).
	FederatedAvatarsOff bool
	// ImageConcurrency is how many image fetches may run upstream at once,
	// ImageQueueWait how long another waits for a slot before a 503, and
	// ImageCacheTTL how long a fetched image is reused. Zero means the
	// defaults (8, 5s and 5m).
	ImageConcurrency int
	ImageQueueWait   time.Duration
	ImageCacheTTL    time.Duration
	// ImageDiskCache keeps resized thumbnails on disk behind the memory cache.
	// Nil means no disk tier.
	ImageDiskCache *imagecache.Cache
	// SkippedAvatarTTL is how long a host a Forgejo avatar was refused for
	// stays in the settings payload after the last refusal. Zero means 10m.
	SkippedAvatarTTL time.Duration
	// SkippedAvatarNow replaces the clock the skipped-avatar list ages by.
	// Only tests set it; nil means time.Now.
	SkippedAvatarNow func() time.Time

	// skipped is set by NewMux, shared by the image and settings handlers.
	skipped *skippedAvatars
	// degraded records the parts a dashboard answer went without.
	degraded *degradedEvents
	// memory is what the memory stats ask, set by NewMux; the stores built
	// after it add themselves.
	memory *memstats.Registry
	// jobLogs keeps the logs of finished jobs, set by NewMux.
	jobLogs *jobLogCache
	// runChecks keeps the jobs of finished scheduled and deployment runs, set by NewMux.
	runChecks *runChecksCache
	// manifests holds the App creations waiting for GitHub's redirect, set by NewMux.
	manifests *manifestStates
	// heldApp is the GitHub App of the current setup hold, set by NewMux.
	heldApp *heldAppStore
	// appPermissionOutage thins the warning for a failed permission read, set by NewMux.
	appPermissionOutage *permissionOutage
	// installationGrants keeps what installations accepted, set by NewMux.
	installationGrants *installationGrants
	// acceptance keeps the same for longer, for the page's notice.
	acceptance *installationGrants
	// ActionsBilling reads what organizations used of their included Actions
	// use. Nil lists no account.
	ActionsBilling ActionsBillingReader
	// allowanceReadings keeps what ActionsBilling answered, set by NewMux.
	allowanceReadings *allowanceReadings
	// AccessTokens reads what tokens organizations approved. Nil lists none.
	AccessTokens dashboard.AccessTokenReader
	// TokenReads keeps when those were last read. Nil gets a fresh one.
	TokenReads *TokenReads
	// installationsPending says a sign-in could not list or save the account's
	// installations, so a setup read still has to. Set by NewMux.
	installationsPending *atomic.Bool
	// needs keeps the Needs you lines for the counts on the board, set by NewMux.
	needs *needsTally
	// mirrorReads is the one set of kept push mirror reads, set by NewMux.
	mirrorReads *MirrorReads
	// MergesInFlight tracks the merges under way, so auto-merge changes for the
	// same pull request are refused meanwhile. A click, the background
	// auto-merge pass and a merge-stack job all mark it, because the composition
	// root hands the same one to the Service. NewMux makes one when it is nil.
	MergesInFlight *dashboard.MergesInFlight

	// Database and Dashboard back GET /readyz. Either may be nil, in which
	// case that check is skipped.
	Database  DatabasePinger
	Dashboard FirstRefreshGate

	// ReadyProbeTimeout bounds the database ping and ReadyCacheTTL is how
	// long its result is reused; zero means the defaults (2s and 3s).
	ReadyProbeTimeout time.Duration
	ReadyCacheTTL     time.Duration
	// Drain, once started, makes /readyz answer 503 so a router stops
	// sending traffic before shutdown. Nil never drains.
	Drain *Drain

	// Service holds the one Aggregator, built from the saved Credentials via
	// BuildSources.
	Service *dashboard.Service
	// DisconnectTimeout is how long a disconnect's removal, and any rebuild
	// of the sources, may each take; zero means the default. Only tests set it.
	DisconnectTimeout time.Duration
	// BeforeSetupRebuild, when set, is called with the setup read's request
	// context after it saved the account's installations and before it
	// rebuilds the sources. Only tests set it.
	BeforeSetupRebuild func(ctx context.Context)
	// FirstLoadWait is how long a read waits for the first refresh; zero
	// means the default. Only tests set it.
	FirstLoadWait time.Duration
	// MirrorSyncWait is how long "Sync now" on a push mirror waits for the
	// forge to report the sync it was asked for; zero means ten seconds.
	MirrorSyncWait time.Duration
	// BuildSources makes the forge sources from the saved Credentials.
	BuildSources func(c settings.Credentials) []dashboard.Source

	// Push sends the notifications of #8043 and keeps their devices. Nil
	// answers the notification routes 503.
	Push *push.Service

	// ReadAccess starts the hourly access read for the notification watch.
	// Nil is Service's.
	ReadAccess func(context.Context)

	// PublicOrigin is this instance's own externally-reachable origin
	// (RP_ORIGIN — the same value WebAuthn's relying-party config
	// already requires be set correctly, reused rather than adding a
	// second "what's my own address" env var). The dashboard
	// summary uses it to flag a webhook aimed at the wrong origin;
	// matching an existing hook (dashboard.WebhookTargetsPath) only
	// ever compares by path.
	PublicOrigin string

	// GitHubAppRuntime is the GitHub App the running board acts as, which a
	// saved or removed App changes with no restart (#5337). Nil means the App
	// never changes while running, and the GitHubApp* fields below stand.
	GitHubAppRuntime GitHubAppRuntime
	// GitHubAppVerifier asks GitHub who an App entered by hand is, before it
	// is saved.
	GitHubAppVerifier GitHubAppVerifier
	// GitHubAppCreator finishes an App made from GitHub's manifest flow. Nil
	// leaves the creation routes answering 500.
	GitHubAppCreator GitHubAppCreator
	// ServerEvents keeps what the server did: one event per request, by route
	// pattern. Nil records nothing.
	ServerEvents EventRecorder
	// ServerEventLog reads those events back. Nil reads as none.
	ServerEventLog EventReader
	// PermissionCheckTimeout is how long the read of a saved app's permissions
	// may take; zero or negative means the default (5s). Only tests set it.
	PermissionCheckTimeout time.Duration
	// ManifestNow replaces the clock the manifest flow's states, the cached
	// installation permissions and the permission warning expire by.
	// Only tests set it.
	ManifestNow func() time.Time
	// AuthEventsNow is the clock repeated auth events are coalesced by. Nil
	// means time.Now.
	AuthEventsNow func() time.Time
	authEvents    *authEvents

	// GitHubAppConfigured is whether the board has a GitHub App (#620), saved
	// in Settings. Settings reports it, so the UI can explain why no
	// installation is read without one.
	GitHubAppConfigured bool

	// GitHubAppID and GitHubAppClientID describe that App.
	GitHubAppID       int64
	GitHubAppClientID string

	// GitHubAppSlug is the App's URL name, which the setup page needs to link
	// to its install page. Empty means the page has no install link to offer.
	GitHubAppSlug string

	// AppContext is the process's own long-lived context (canceled on
	// shutdown), not any one request's — a handler that starts a
	// Service-owned background refresh goroutine has to root it here, not
	// in the *http.Request context that dies the moment that handler
	// returns.
	AppContext context.Context
}

// GitHubAppInUse is the App the running board reads and signs in with.
type GitHubAppInUse struct {
	// Configured is whether there is an App at all.
	Configured bool
	ID         int64
	ClientID   string
	Slug       string
}

// GitHubAppApplied is what making a changed App take effect did besides
// switching to it.
type GitHubAppApplied struct {
	// SignInRemoved is true when the App ID changed, so the linked sign-in and
	// the installations, which belong to the old App, were removed.
	SignInRemoved bool
	// Revoked is whether GitHub confirmed revoking the old grant; nil when
	// there was none to revoke.
	Revoked *bool
}

// GitHubAppRuntime is the board's live GitHub App.
type GitHubAppRuntime interface {
	// Current is the App in use now.
	Current() GitHubAppInUse
	// Apply reads the saved App again and switches reads, installation tokens
	// and sign-ins to it. It leaves everything as it was on an error.
	Apply(ctx context.Context) (GitHubAppApplied, error)
	// Remove deletes the saved App, leaving none. The sign-in and installations
	// end in the same transaction. Removing nothing succeeds, so a failure can
	// be retried.
	Remove(ctx context.Context) (GitHubAppApplied, error)
}

// githubAppInUse is the App in use now: the runtime's, or the one the start-up
// fields describe when nothing changes it.
func (d Deps) githubAppInUse() GitHubAppInUse {
	if d.GitHubAppRuntime != nil {
		return d.GitHubAppRuntime.Current()
	}

	return GitHubAppInUse{
		Configured: d.GitHubAppConfigured, ID: d.GitHubAppID,
		ClientID: d.GitHubAppClientID, Slug: d.GitHubAppSlug,
	}
}

// ApplyGitHubApp makes a changed GitHub App take effect with no restart: the
// runtime switches to it, then the sources are rebuilt so the next read uses it.
// A caller that saved or removed an App calls it once the store holds the change.
func ApplyGitHubApp(ctx context.Context, deps Deps) (GitHubAppApplied, error) {
	if deps.GitHubAppRuntime == nil {
		return GitHubAppApplied{}, nil
	}

	applied, err := deps.GitHubAppRuntime.Apply(ctx)
	if err != nil {
		return GitHubAppApplied{}, fmt.Errorf("apply the GitHub App: %w", err)
	}

	if err := rebuildSources(ctx, deps); err != nil {
		return applied, fmt.Errorf("rebuild the sources: %w", err)
	}

	return applied, nil
}

// RemoveGitHubApp deletes the saved GitHub App and switches the running board
// to what is left. Without a runtime it only deletes.
func RemoveGitHubApp(ctx context.Context, deps Deps) (GitHubAppApplied, error) {
	if deps.GitHubAppRuntime == nil {
		if err := deps.SettingsStore.DeleteGitHubApp(ctx); err != nil {
			return GitHubAppApplied{}, fmt.Errorf("delete the GitHub App: %w", err)
		}

		return GitHubAppApplied{}, nil
	}

	applied, err := deps.GitHubAppRuntime.Remove(ctx)
	if err != nil {
		return GitHubAppApplied{}, fmt.Errorf("remove the GitHub App: %w", err)
	}

	if err := rebuildSources(ctx, deps); err != nil {
		return applied, fmt.Errorf("rebuild the sources: %w", err)
	}

	return applied, nil
}

// NewMux wires the handlers registered against api/openapi.yaml: liveness, readiness,
// passkey registration/login/session, settings, the aggregated
// dashboard snapshot, and the static frontend that consumes it.
//
// The dashboard itself, and the page that renders it, require a valid
// session; registration, login and the handful of static assets a login
// page needs (its own HTML/JS, the shared stylesheet, the favicon) don't.
//
//nolint:funlen // a route table: one statement per route, which splitting would only scatter
func NewMux(deps Deps) http.Handler {
	skippedNow := deps.SkippedAvatarNow
	if skippedNow == nil {
		skippedNow = time.Now
	}
	if deps.ClientReportLimiter == nil {
		deps.ClientReportLimiter = ratelimit.New(clientReportBurst, clientReportEvery, time.Now)
	}
	if deps.SetupCodeLimiter == nil {
		deps.SetupCodeLimiter = ratelimit.New(SetupCodeTries, SetupCodeWait, time.Now)
	}
	if deps.SetupHoldLimiter == nil {
		deps.SetupHoldLimiter = ratelimit.New(SetupHoldTries, SetupHoldWait, time.Now)
	}
	if deps.RunnerWatch == nil {
		deps.RunnerWatch = &dashboard.RunnerWatch{}
	}
	if deps.MirrorReads == nil {
		deps.MirrorReads = NewMirrorReads()
	}
	if deps.TokenReads == nil {
		deps.TokenReads = NewTokenReads()
	}
	deps.mirrorReads = deps.MirrorReads
	deps.skipped = newSkippedAvatars(deps.SkippedAvatarTTL, skippedNow)
	deps.degraded = newDegradedEvents(deps.ServerEvents, time.Now)
	deps.jobLogs = newJobLogCache(jobLogCacheBytes)
	if deps.NoticeReads == nil {
		deps.NoticeReads = NewNoticeReads()
	}
	deps.memory = memorySources(deps)
	deps.memory.Add(deps.jobLogs)
	deps.runChecks = newRunChecksCache()
	deps.memory.Add(deps.runChecks)
	deps.installationsPending = &atomic.Bool{}
	if deps.MergesInFlight == nil {
		deps.MergesInFlight = &dashboard.MergesInFlight{}
	}
	deps.needs = &needsTally{}
	deps.authEvents = newAuthEvents(deps.ServerEvents, deps.AuthEventsNow)
	deps.manifests = newManifestStates(deps.ManifestNow)
	deps.heldApp = &heldAppStore{}
	deps.appPermissionOutage = newPermissionOutage(deps.ManifestNow)
	deps.installationGrants = newInstallationGrants(deps.ManifestNow)
	deps.acceptance = newInstallationGrants(deps.ManifestNow)
	deps.acceptance.keep = acceptanceWindow
	deps.allowanceReadings = newAllowanceReadings(deps.ManifestNow)
	wireWaysIn(deps)
	mux := http.NewServeMux()

	mux.HandleFunc("GET /healthz", handleHealth)
	mux.HandleFunc("GET /readyz", handleReady(deps))
	mux.HandleFunc("GET /api/v1/status", handleStatus(deps))
	mux.Handle("GET /api/version", auth.RequireAuth(deps.AuthStore)(handleVersion(deps.Version)))

	mux.HandleFunc("GET /api/v1/auth/registration-status", handleRegistrationStatus(deps.AuthService, deps.AuthStore))
	mux.Handle("POST /api/v1/auth/setup-hold", handleSetupHoldStart(deps))
	mux.Handle("DELETE /api/v1/auth/setup-hold", handleSetupHoldEnd(deps))
	mux.Handle("POST /api/v1/auth/setup-code", deps.authStep(stepSetupCode, fixedProvider(providerPasskey), recordSuccess, limitSetupCodes(deps, handleSetupCode(deps.AuthStore))))
	mux.HandleFunc("GET /api/v1/auth/methods", handleAuthMethods(deps))
	mux.Handle("POST /api/v1/auth/register/begin", deps.authStep(stepRegister, fixedProvider(providerPasskey), quietSuccess, limitAuthAttempts(deps, handleRegisterBegin(deps.AuthService))))
	mux.Handle("POST /api/v1/auth/register/finish", deps.authStep(stepRegister, fixedProvider(providerPasskey), recordSuccess, limitAuthAttempts(deps, handleRegisterFinish(deps))))
	mux.Handle("POST /api/v1/auth/login/begin", deps.authStep(stepSignIn, fixedProvider(providerPasskey), quietSuccess, limitAuthAttempts(deps, handleLoginBegin(deps.AuthService))))
	mux.Handle("POST /api/v1/auth/login/finish", deps.authStep(stepSignIn, fixedProvider(providerPasskey), recordSuccess, limitAuthAttempts(deps, handleLoginFinish(deps))))
	mux.Handle("POST /api/v1/auth/oauth/{forge}/begin", deps.authStep(stepForgeSignInBegin, forgeOfPath, quietSuccess, limitAuthAttempts(deps, handleAuthOAuthBegin(deps))))
	mux.Handle("POST /api/v1/auth/logout", deps.authStep(stepSignOut, fixedProvider(providerPasskey), quietSuccess, handleLogout(deps.AuthStore)))
	mux.Handle("GET /api/v1/auth/session", auth.RequireAuth(deps.AuthStore)(handleGetSession(deps.AuthStore)))

	mux.Handle("GET /api/v1/dashboard", auth.RequireAuth(deps.AuthStore)(handleDashboard(deps)))
	mux.Handle("GET /api/v1/main-branches", auth.RequireAuth(deps.AuthStore)(handleMainBranches(deps)))
	mux.Handle("GET /api/v1/actions-allowance", auth.RequireAuth(deps.AuthStore)(handleActionsAllowance(deps)))
	// A session only: an API token or MCP never sees a secret alert.
	mux.Handle("GET /api/v1/secret-alerts", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindAdvisories, handleSecretAlerts(deps))))
	// A session only: an API token or MCP never sees a report's title.
	mux.Handle("GET /api/v1/vulnerability-reports", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindAdvisories, handleVulnerabilityReports(deps))))
	// A session only: an API token or MCP never sees a token's name.
	mux.Handle("GET /api/v1/expiring-access-tokens", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindAdvisories, handleExpiringAccessTokens(deps))))
	// A session only: an API token or MCP never sees a code scanning alert.
	mux.Handle("GET /api/v1/code-scanning-alerts", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindAdvisories, handleCodeScanningAlerts(deps))))
	// A session only, and a read of the forge on each call (at most one a minute
	// per repository).
	mux.Handle("GET /api/v1/offline-runners", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindAdvisories, handleOfflineRunners(deps))))
	// A session only: an API token or MCP never sees which keys or accounts
	// were added.
	mux.Handle("GET /api/v1/access-changes", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindAdvisories, handleAccessChanges(deps))))
	mux.Handle("POST /api/v1/access-changes/{id}/dismiss", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindUserAction, handleAccessChangeDismissal(deps, false))))
	mux.Handle("POST /api/v1/access-changes/{id}/restore", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindUserAction, handleAccessChangeDismissal(deps, true))))
	// A session only, as the lists these items come from are.
	mux.Handle("POST /api/v1/needs-you/hide", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindUserAction, handleNeedsYouHide(deps))))
	mux.Handle("POST /api/v1/needs-you/unhide", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindUserAction, handleNeedsYouUnhide(deps))))
	mux.Handle("POST /api/v1/needs-you/refresh", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindUserAction, handleNeedsYouRefresh(deps))))
	// A session only: which versions were published is read where the page
	// shows a row, and the webhook is the only source.
	mux.Handle("GET /api/v1/packages", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindAdvisories, handlePackages(deps))))
	mux.Handle("GET /api/v1/main-branches/advisories", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindAdvisories, handleAdvisoryList(deps))))
	mux.Handle("GET /api/v1/push-mirrors", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindAdvisories, handlePushMirrors(deps, deps.MirrorReads))))
	mux.Handle("POST /api/v1/push-mirrors/sync", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindUserAction, handleSyncPushMirrors(deps, deps.MirrorReads))))
	mux.Handle("POST /api/v1/checks/approve-run", auth.RequireSession(deps.AuthStore)(tagKind(apistats.KindUserAction, handleApproveRun(deps))))
	mux.Handle("GET /api/v1/forge-notifications", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleForgeNotifications(deps))))
	mux.Handle("POST /api/v1/checks/cancel-run", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handleCancelRun(deps))))
	mux.Handle("GET /api/v1/workflows", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleRunnableWorkflows(deps))))
	mux.Handle("POST /api/v1/workflows/run", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handleRunWorkflow(deps))))
	mux.Handle("GET /api/v1/checks/log", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleJobLog(deps))))
	mux.Handle("GET /api/v1/checks/scheduled-run", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleScheduledRunJobs(deps))))
	mux.Handle("GET /api/v1/checks/scheduled-run/checks", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleScheduledRunChecks(deps))))
	mux.Handle("GET /api/v1/checks/deployment-run/checks", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleDeploymentRunChecks(deps))))
	mux.Handle("GET /api/v1/images", auth.RequireAuth(deps.AuthStore)(handleImage(deps)))
	mux.Handle("GET /api/v1/stats/forge-api", auth.RequireAuth(deps.AuthStore)(handleForgeAPIStats(deps)))
	mux.Handle("GET /api/v1/stats/webhook-facts", auth.RequireAuth(deps.AuthStore)(handleWebhookFactStats(deps)))
	mux.Handle("GET /api/v1/stats/memory", auth.RequireAuth(deps.AuthStore)(handleMemoryStats(deps)))
	mux.Handle(serverEventsPattern, auth.RequireAuth(deps.AuthStore)(handleServerEvents(deps)))
	mux.Handle(serverEventFacetsPattern, auth.RequireAuth(deps.AuthStore)(handleServerEventFacets(deps)))
	watches := newCheckWatches()
	deps.memory.Add(watches)
	mux.Handle("GET /api/v1/dashboard/stream", auth.RequireAuth(deps.AuthStore)(handleDashboardStream(deps, watches)))
	mux.Handle("POST "+streamWatchPath, auth.RequireAuth(deps.AuthStore)(handleStreamWatch(watches)))
	mux.Handle("POST /api/v1/presence", auth.RequireSession(deps.AuthStore)(handleDashboardPresence(deps)))
	mux.Handle("POST "+clientReportPath, auth.RequireSession(deps.AuthStore)(limitClient(deps.ClientReportLimiter, deps.TrustedProxies, handleClientReport(), refuseClientReport)))
	mux.Handle("POST /api/v1/dashboard/refresh", auth.RequireAuth(deps.AuthStore)(handleDashboardRefresh(deps)))
	// The Streamable HTTP transport itself routes GET (a standalone SSE
	// stream), POST (JSON-RPC requests) and DELETE (session close) on
	// this one path -- registering all three against the same handler
	// instance, since a bare, method-less "/api/v1/mcp" pattern conflicts
	// with the "GET /" catch-all registered below (ServeMux requires an
	// unambiguous method/path precedence between any two patterns).
	mcpHandler := recordRefusedToolCalls(deps.ServerEvents, auth.RequireAuth(deps.AuthStore), newMCPHandler(deps))
	mux.Handle("GET /api/v1/mcp", mcpHandler)
	mux.Handle("POST /api/v1/mcp", mcpHandler)
	mux.Handle("DELETE /api/v1/mcp", mcpHandler)
	mux.Handle("GET /api/v1/settings", auth.RequireAuth(deps.AuthStore)(handleSettingsGet(deps)))
	mux.Handle("POST /api/v1/connections/forgejo", orHeld(deps, heldForgejoStart(deps), auth.RequireSession(deps.AuthStore)(handleForgejoConnectionStart(deps))))
	mux.Handle("DELETE /api/v1/connections/forgejo", auth.RequireSession(deps.AuthStore)(auth.RequirePasskeySessionOnceRegistered(deps.AuthStore)(handleForgejoConnectionDelete(deps))))
	mux.Handle("GET /api/v1/connections/forgejo/callback", loginOrConnect(deps, forgejoForge, heldForgejoCallback(deps, orSignInAgain(deps.AuthStore, forgejoReturn(deps), auth.RequireSession(deps.AuthStore)(deps.authStep(stepConnect, fixedProvider(forgejoForge), recordSuccess, handleForgejoConnectionCallback(deps)))))))
	mux.Handle("POST /api/v1/connections/github", orHeldForGitHub(deps, heldGitHubStart(deps), auth.RequireSession(deps.AuthStore)(handleGitHubConnectionStart(deps))))
	mux.Handle("DELETE /api/v1/connections/github", auth.RequireSession(deps.AuthStore)(auth.RequirePasskeySessionOnceRegistered(deps.AuthStore)(handleGitHubConnectionDelete(deps))))
	mux.Handle("GET /api/v1/connections/github/callback", loginOrConnect(deps, githubForge, heldGitHubCallback(deps, orSignInAgain(deps.AuthStore, githubReturn(deps), auth.RequireSession(deps.AuthStore)(deps.authStep(stepConnect, fixedProvider(githubForge), recordSuccess, handleGitHubConnectionCallback(deps)))))))
	mux.Handle("PUT /api/v1/connections/forgejo/notifications", auth.RequireSession(deps.AuthStore)(handleForgejoNotificationsTurnOn(deps)))
	mux.Handle("PUT /api/v1/connections/{forge}/sign-in", auth.RequireSession(deps.AuthStore)(handleConnectionSignIn(deps)))
	mux.Handle("GET /api/v1/connections/github/app", orHeldForGitHub(deps, heldAppGet(deps), auth.RequireSession(deps.AuthStore)(handleGitHubAppGet(deps))))
	mux.Handle("GET /api/v1/connections/github/app/unaccepted", auth.RequireSession(deps.AuthStore)(handleGitHubAppUnaccepted(deps)))
	mux.Handle("PUT /api/v1/connections/github/app", orHeldForGitHub(deps, heldAppSave(deps), auth.RequireSession(deps.AuthStore)(deps.authStep(stepAppSave, fixedProvider(githubForge), recordSuccess, handleGitHubAppSave(deps)))))
	mux.Handle("DELETE /api/v1/connections/github/app", auth.RequireSession(deps.AuthStore)(deps.authStep(stepAppRemove, fixedProvider(githubForge), recordSuccess, handleGitHubAppDelete(deps))))
	mux.Handle("POST /api/v1/connections/github/app/replacement", auth.RequireSession(deps.AuthStore)(handleGitHubAppReplacementStart(deps)))
	mux.Handle("DELETE /api/v1/connections/github/app/replacement", auth.RequireSession(deps.AuthStore)(handleGitHubAppReplacementCancel(deps)))
	mux.Handle("POST /api/v1/connections/github/app/replacement/check", auth.RequireSession(deps.AuthStore)(deps.authStep(stepAppRemove, fixedProvider(githubForge), recordSuccess, handleGitHubAppReplacementCheck(deps))))
	mux.Handle("POST /api/v1/connections/github/app/manifest", orHeldForGitHub(deps, heldManifestStart(deps), auth.RequireSession(deps.AuthStore)(handleGitHubAppManifestStart(deps))))
	mux.Handle("GET /api/v1/connections/github/app/created", orHeldForGitHub(deps, heldAppCreated(deps), orSignInAgain(deps.AuthStore, deps.manifests.returnFor, auth.RequireSession(deps.AuthStore)(deps.authStep(stepAppManifest, fixedProvider(githubForge), recordSuccess, handleGitHubAppCreated(deps))))))
	mux.Handle("GET /api/v1/connections/github/installed", orSignInAgain(deps.AuthStore, installReturn, auth.RequireSession(deps.AuthStore)(deps.authStep(stepInstallations, fixedProvider(githubForge), recordSuccess, handleGitHubInstalled(deps)))))
	mux.Handle("GET /api/v1/setup", orHeld(deps, heldSetupView(deps), auth.RequireAuth(deps.AuthStore)(handleSetupGet(deps))))
	mux.Handle("POST /api/v1/setup/forgejo-instance", orHeld(deps, heldInstanceCheck(deps), auth.RequireAuth(deps.AuthStore)(handleSetupVerifyInstance())))
	mux.Handle("GET /api/v1/settings/summary", auth.RequireAuth(deps.AuthStore)(handleSettingsSummaryGet(deps)))
	mux.Handle("PUT /api/v1/settings/installations/{id}", auth.RequireSession(deps.AuthStore)(handleInstallationShowPut(deps)))
	mux.Handle("PUT /api/v1/settings", auth.RequireSession(deps.AuthStore)(handleSettingsPut(deps)))
	mux.Handle("GET /api/v1/settings/theme", auth.RequireAuth(deps.AuthStore)(handleThemeGet(deps.SettingsStore)))
	mux.Handle("PUT /api/v1/settings/theme", auth.RequireAuth(deps.AuthStore)(handleThemePut(deps.SettingsStore)))
	mux.Handle("GET /api/v1/settings/notifications", auth.RequireSession(deps.AuthStore)(handleNotificationsGet(deps)))
	mux.Handle("PUT /api/v1/settings/notifications", auth.RequireSession(deps.AuthStore)(handleNotificationsPut(deps)))
	mux.Handle("PUT /api/v1/settings/notifications/subscription", auth.RequireSession(deps.AuthStore)(handleNotificationSubscriptionPut(deps)))
	mux.Handle("DELETE /api/v1/settings/notifications/subscription", auth.RequireSession(deps.AuthStore)(handleNotificationSubscriptionDelete(deps)))
	mux.Handle("POST /api/v1/settings/notifications/test", auth.RequireSession(deps.AuthStore)(handleNotificationTest(deps)))
	mux.Handle("GET /api/v1/settings/timezone", auth.RequireAuth(deps.AuthStore)(handleTimezoneGet(deps.SettingsStore)))
	mux.Handle("PUT /api/v1/settings/timezone", auth.RequireAuth(deps.AuthStore)(handleTimezonePut(deps.SettingsStore)))
	mux.Handle("GET /api/v1/settings/filter-state", auth.RequireSession(deps.AuthStore)(handleFilterStateGet(deps.SettingsStore)))
	mux.Handle("PUT /api/v1/settings/filter-state", auth.RequireSession(deps.AuthStore)(handleFilterStatePut(deps.SettingsStore)))
	mux.Handle("GET /api/v1/auth/credentials", auth.RequireAuth(deps.AuthStore)(handleCredentialsGet(deps.AuthStore)))
	mux.Handle("POST /api/v1/auth/credentials/begin", auth.RequireSession(deps.AuthStore)(auth.RequirePasskeySessionOnceRegistered(deps.AuthStore)(handleCredentialsAddBegin(deps.AuthService))))
	mux.Handle("POST /api/v1/auth/credentials/finish", auth.RequireSession(deps.AuthStore)(auth.RequirePasskeySessionOnceRegistered(deps.AuthStore)(deps.authStep(stepPasskeyAdd, fixedProvider(providerPasskey), recordSuccess, handleCredentialsAddFinish(deps)))))
	mux.Handle("PATCH /api/v1/auth/credentials/{id}", auth.RequireSession(deps.AuthStore)(handleCredentialsRename(deps.AuthStore)))
	mux.Handle("DELETE /api/v1/auth/credentials/{id}", auth.RequireSession(deps.AuthStore)(deps.authStep(stepPasskeyRemove, fixedProvider(providerPasskey), recordSuccess, handleCredentialsDelete(deps))))
	mux.Handle("GET /api/v1/tokens", auth.RequireAuth(deps.AuthStore)(handleTokensGet(deps.AuthStore)))
	mux.Handle("POST /api/v1/tokens", auth.RequireSession(deps.AuthStore)(deps.authStep(stepTokenCreate, fixedProvider(providerToken), recordSuccess, handleTokensPost(deps.AuthStore))))
	mux.Handle("DELETE /api/v1/tokens/{id}", auth.RequireSession(deps.AuthStore)(deps.authStep(stepTokenRevoke, fixedProvider(providerToken), recordSuccess, handleTokensDelete(deps.AuthStore))))
	mux.Handle("POST /api/v1/repos/ignore", auth.RequireAuth(deps.AuthStore)(handleRepoIgnore(deps)))
	mux.Handle("POST /api/v1/repos/unignore", auth.RequireAuth(deps.AuthStore)(handleRepoUnignore(deps)))
	mux.Handle("POST /api/v1/repos/auto-update-branch/enable", auth.RequireAuth(deps.AuthStore)(handleAutoUpdateBranchEnable(deps)))
	mux.Handle("POST /api/v1/repos/auto-update-branch/disable", auth.RequireAuth(deps.AuthStore)(handleAutoUpdateBranchDisable(deps)))
	mux.Handle("POST /api/v1/repos/rebase-bots/enable", auth.RequireAuth(deps.AuthStore)(handleRebaseBotsEnable(deps)))
	mux.Handle("POST /api/v1/repos/rebase-bots/disable", auth.RequireAuth(deps.AuthStore)(handleRebaseBotsDisable(deps)))
	mux.Handle("PUT /api/v1/pull-requests/auto-update/pages", auth.RequireAuth(deps.AuthStore)(handlePageAutoUpdate(deps)))
	mux.Handle("PUT /api/v1/repos/defaults", auth.RequireAuth(deps.AuthStore)(handleRepoDefault(deps)))
	mux.Handle("POST /api/v1/pull-requests/merge", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handlePullRequestMerge(deps))))
	mux.Handle("POST /api/v1/pull-requests/auto-merge", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handlePullRequestAutoMerge(deps))))
	mux.Handle("POST /api/v1/pull-requests/hide", auth.RequireAuth(deps.AuthStore)(handlePullRequestHide(deps)))
	mux.Handle("POST /api/v1/pull-requests/unhide", auth.RequireAuth(deps.AuthStore)(handlePullRequestUnhide(deps)))
	mux.Handle("POST /api/v1/pull-requests/auto-update", auth.RequireAuth(deps.AuthStore)(handlePullRequestAutoUpdate(deps)))
	mux.Handle("POST /api/v1/pull-requests/auto-update/retry", auth.RequireAuth(deps.AuthStore)(handlePullRequestAutoUpdateRetry(deps)))
	mux.Handle("POST /api/v1/pull-requests/auto-merge/cancel", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handlePullRequestAutoMergeCancel(deps))))
	mux.Handle("POST /api/v1/pull-requests/close", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handlePullRequestClose(deps))))
	mux.Handle("POST /api/v1/pull-requests/reopen", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handlePullRequestReopen(deps))))
	mux.Handle("POST /api/v1/pull-requests/update-branch", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handlePullRequestUpdateBranch(deps))))
	mux.Handle("POST /api/v1/main-branches/rerun-checks", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handleMainBranchRerunChecks(deps))))
	mux.Handle("POST /api/v1/scheduled-workflows/rerun-checks", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handleScheduledRunRerunChecks(deps))))
	mux.Handle("POST /api/v1/pull-requests/rerun-checks", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handlePullRequestRerunChecks(deps))))
	mux.Handle("POST /api/v1/pull-requests/bot-rebase", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handlePullRequestBotRebase(deps))))
	mux.Handle("POST /api/v1/pull-requests/bot-rebase/cancel", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handlePullRequestBotRebaseCancel(deps))))
	mux.Handle("GET /api/v1/queued-actions", auth.RequireAuth(deps.AuthStore)(handleQueuedActionsList(deps)))
	mux.Handle("POST /api/v1/queued-actions", auth.RequireAuth(deps.AuthStore)(handleQueuedActionsCreate(deps)))
	mux.Handle("DELETE /api/v1/queued-actions/{id}", auth.RequireAuth(deps.AuthStore)(handleQueuedActionsCancel(deps)))
	mux.Handle("POST /api/v1/merge-stack-jobs", auth.RequireAuth(deps.AuthStore)(handleMergeStackJobsCreate(deps)))
	mux.Handle("GET /api/v1/merge-stack-jobs/{id}", auth.RequireAuth(deps.AuthStore)(handleMergeStackJobsGet(deps)))
	mux.Handle("GET /api/v1/pull-requests/rerunnable", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handlePullRequestRerunnable(deps))))
	mux.Handle("GET /api/v1/pull-requests/checks", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handlePullRequestChecks(deps))))
	mux.Handle("GET /api/v1/pull-requests/merge-state", auth.RequireAuth(deps.AuthStore)(handlePullRequestMergeState(deps)))
	mux.Handle("GET /api/v1/pull-requests/details", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handlePullRequestDetails(deps))))
	mux.Handle("GET /api/v1/milestones/{forge}/{owner}/{repo}/{number}/issues", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleMilestoneIssues(deps))))
	mux.Handle("GET /api/v1/scheduled-workflows", auth.RequireAuth(deps.AuthStore)(handleScheduledWorkflows(deps)))
	mux.Handle("GET /api/v1/scheduled-workflows/runs", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleScheduledRunHistory(deps))))
	mux.Handle("GET /api/v1/releases", auth.RequireAuth(deps.AuthStore)(handleReleasesList(deps)))
	mux.Handle("GET /api/v1/milestones", auth.RequireAuth(deps.AuthStore)(handleMilestonesList(deps)))
	mux.Handle("POST /api/v1/milestones/close", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handleMilestoneClose(deps))))
	mux.Handle("POST /api/v1/milestones/reopen", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handleMilestoneReopen(deps))))
	mux.Handle("GET /api/v1/environments/deployments", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleDeploymentHistory(deps))))
	mux.Handle("GET /api/v1/releases/details", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleReleaseDetails(deps))))
	mux.Handle("POST /api/v1/issues/close", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handleIssueClose(deps))))
	mux.Handle("POST /api/v1/issues/reopen", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handleIssueReopen(deps))))
	mux.Handle("POST /api/v1/issues/comment", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindUserAction, handleIssueComment(deps))))
	mux.Handle("GET /api/v1/issues/closed", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleClosedIssues(deps))))
	mux.Handle("GET /api/v1/pull-requests/closed", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleClosedPullRequests(deps))))
	mux.Handle("GET /api/v1/issues/closed/compact", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleCompactClosed(deps, compactClosedIssues))))
	mux.Handle("GET /api/v1/pull-requests/closed/compact", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleCompactClosed(deps, compactClosedPullRequests))))
	mux.Handle("POST /api/v1/references/states", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleReferenceStates(deps))))
	mux.Handle("GET /api/v1/issues/details", auth.RequireAuth(deps.AuthStore)(tagKind(apistats.KindDetails, handleIssueDetails(deps))))

	// Not session-authenticated like everything above — the path's token
	// is the webhook token saved in the settings, and the request's own HMAC signature is what
	// proves it actually came from their forge. See internal/api/webhooks.go.
	warmUp := func(ctx context.Context) { warmUpAggregator(ctx, deps) }
	mux.HandleFunc("POST /api/webhooks/github/{webhookToken}", handleGitHubWebhook(deps.AppContext, deps.SettingsStore, deps.Service, warmUp, newInstallationHandler(deps), deps.ServerEvents, deps.ClosedPullRequests, deps.ClosedIssues, scheduledRecorder(deps), deps.Approvals, deps.ReportDelivered, func(ctx context.Context) string { return OwnLogin(ctx, deps, dashboard.ForgeGitHub) }))
	mux.HandleFunc("POST /api/webhooks/forgejo/{webhookToken}", handleForgejoWebhook(deps.AppContext, deps.SettingsStore, deps.Service, warmUp, deps.ServerEvents, deps.ClosedPullRequests, scheduledRecorder(deps), deps.Approvals, func(d dashboard.Delivery) { dropDeliveredNotices(deps, d) }))

	static := embeddedStatic()
	publicFiles := newStaticHandlerWithETags(static, embeddedETags(), false)
	privateFiles := newStaticHandlerWithETags(static, embeddedETags(), true)

	// The dashboard page and the settings page need a session, same as
	// the API they call — an
	// unauthenticated visitor is bounced to the login page rather than
	// shown an empty shell asking it to fetch data it isn't allowed to
	// have. Everything else under static/ (the login page itself, the
	// shared stylesheet, the favicon) stays public; these specific paths
	// are more specific than the catch-all "/" below and win for them.
	mux.Handle("GET /{$}", requireAuthPage(deps.AuthStore, privateFiles))
	mux.Handle("GET /settings.html", requireAuthPage(deps.AuthStore, privateFiles))
	// Who is signed in, their passkeys and linked accounts (#8449).
	mux.Handle("GET /account", requireAuthPage(deps.AuthStore, servePage("/account.html", privateFiles)))
	mux.Handle("GET /account.html", requireAuthPage(deps.AuthStore, privateFiles))
	// The first-login setup page. The connect callbacks send the browser to
	// the bare /setup (#4026); the build writes setup.html.
	mux.Handle("GET /setup", setupPage(deps, servePage("/setup.html", privateFiles)))
	mux.Handle("GET /setup.html", setupPage(deps, privateFiles))
	mux.Handle("GET /issues.html", requireAuthPage(deps.AuthStore, privateFiles))
	mux.Handle("GET /insights.html", requireAuthPage(deps.AuthStore, privateFiles))
	// Everything that waits on the account (#8875).
	mux.Handle("GET "+needsYouPagePath, requireAuthPage(deps.AuthStore, privateFiles))
	// Every repository's milestones, open and closed (#8259).
	mux.Handle("GET /milestones.html", requireAuthPage(deps.AuthStore, privateFiles))
	// The audit log: what the server did, from its own record (#7072).
	mux.Handle("GET /audit-log.html", requireAuthPage(deps.AuthStore, privateFiles))
	// Release pull requests, with their own actions (#1107). This was the
	// changelog's address until #1108, which redirected it; the redirect is
	// gone now that the name means this page.
	mux.Handle("GET /releases.html", requireAuthPage(deps.AuthStore, privateFiles))
	// The changelog's newest entry is the running version, so the page and
	// the data it reads need a session too (#4426).
	mux.Handle("GET /changelog.html", requireAuthPage(deps.AuthStore, privateFiles))
	mux.Handle("GET /changelog.json", requireAuthPage(deps.AuthStore, privateFiles))
	mux.Handle("GET /changelog-older.json", requireAuthPage(deps.AuthStore, privateFiles))
	// Dependabot and Renovate's pull requests, on their own page (#1192).
	mux.Handle("GET /bots.html", requireAuthPage(deps.AuthStore, privateFiles))
	// The pull request list was the index until the CI status of every default
	// branch (#1224) took that over (#1279), so it has an address of its own.
	mux.Handle("GET /pull-requests.html", requireAuthPage(deps.AuthStore, privateFiles))
	mux.Handle("GET /login.html", skipSignIn(deps.AuthStore, publicFiles))
	// Help is public, like Disclaimer and Privacy: it is the repository's own
	// docs (#6852). Each address has its file, and without these the file
	// server would list the help/ directory.
	mux.Handle("GET /help", servePage("/help.html", publicFiles))
	mux.Handle("GET /help/{$}", servePage("/help.html", publicFiles))
	mux.Handle("GET /help/{doc}", helpPage(publicFiles))
	mux.Handle("GET /", publicFiles)
	// An unknown API path is JSON, never the page for people (#1175). It covers
	// all of /api/, so a wrong-method webhook call and a bare /api/v1 answer
	// JSON too.
	for _, method := range []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
		mux.HandleFunc(method+" "+apiPrefix, func(w http.ResponseWriter, _ *http.Request) {
			writeJSON(w, http.StatusNotFound, errorBody("not found"))
		})
	}

	return contentSecurityPolicyHeader(noIndex(accessLogMiddleware(deps.Service, deps.ServerEvents, deps.Drain, recoverPanics(static, limitRequestBody(routePattern(mux))))))
}

// contentSecurityPolicy lets the browser load an image from this server and
// nowhere else (#3467). Avatars, logos and embedded images all come through
// GET /api/v1/images, which fetches them from the hosts it allows, so none of
// those hosts belongs here.
const contentSecurityPolicy = "img-src 'self'"

// contentSecurityPolicyHeader sends the policy on every response. A handler
// that wants a stricter one, as the image route does, sets its own over it.
func contentSecurityPolicyHeader(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Security-Policy", contentSecurityPolicy)
		next.ServeHTTP(w, r)
	})
}

// noIndex marks every response, page, script, JSON or error, as not for search
// engines (#1285). This is an internal tool; login and the pages behind it are
// the real barrier, and the header covers whatever slips through. robots.txt
// stays allowing, since a crawler that can't fetch a page never reads this.
func noIndex(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		next.ServeHTTP(w, r)
	})
}

// maxRequestBodyBytes caps what any JSON endpoint reads (#1008). Every body
// here is a handful of short fields; 1 MiB is far past the biggest honest one
// and far below anything that strains the process.
const maxRequestBodyBytes = 1 << 20

// limitRequestBody refuses a body past the cap. A declared length over it is
// answered 413 before the handler reads a byte. A body with no declared
// length (chunked) is cut off at the cap instead, so the handler's own decode
// fails and it answers 400. The forges' webhook routes keep their own, larger
// cap in the handler (maxWebhookBodyBytes), since a forge's payload can be big.
func limitRequestBody(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isWebhookPath(r.URL.Path) {
			next.ServeHTTP(w, r)

			return
		}
		if r.ContentLength > maxRequestBodyBytes {
			writeJSON(w, http.StatusRequestEntityTooLarge, errorBody("request body too large"))

			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)
		next.ServeHTTP(w, r)
	})
}

// requireAuthPage is RequireAuth's page-navigation counterpart: a redirect
// to the login page instead of a JSON 401, since this guards something a
// browser navigates to directly rather than something the frontend's own
// JS calls and can handle a 401 from itself.
func requireAuthPage(store *auth.Store, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token, ok := auth.SessionToken(r)
		if ok {
			if _, err := store.UserForSession(r.Context(), token); err == nil {
				next.ServeHTTP(w, r)

				return
			}
		}
		// The address always starts with the login page's own path, and the
		// request only fills an escaped query value. gosec's G710 taint check
		// reports this on some runs and not others, hence nolintlint too.
		http.Redirect(w, r, signInLocation(r), http.StatusFound) //nolint:gosec,nolintlint // cannot leave this origin
	})
}

// setupPage is the setup page, which the browser holding setup gets too.
func setupPage(deps Deps, page http.Handler) http.Handler {
	held := func(w http.ResponseWriter, r *http.Request, _ string, _ auth.SetupHold) { page.ServeHTTP(w, r) }

	return orHeld(deps, held, requireAuthPage(deps.AuthStore, page))
}

// signInLocation is the login page, told where the visitor was going. The login
// page decides whether next is somewhere it will go.
func signInLocation(r *http.Request) string {
	to := r.URL.RequestURI()
	if to == "/" {
		return "/login.html"
	}

	return "/login.html?next=" + url.QueryEscape(to)
}

// servePage answers a request for one address with the file of another, the
// way a built page is reached at its extensionless address.
func servePage(file string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		clone := r.Clone(r.Context())
		clone.URL.Path = file
		clone.URL.RawPath = ""
		next.ServeHTTP(w, clone)
	})
}

// helpPage serves /help/<doc> from help/<doc>.html. A doc that isn't there, or
// an address that already ends in .html, is left to next as it is.
func helpPage(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		file := r.URL.Path
		if path.Ext(file) == "" {
			file += ".html"
		}
		servePage(file, next).ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
