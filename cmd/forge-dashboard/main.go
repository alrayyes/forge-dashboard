// Command forge-dashboard is the composition root: it wires the SQLite
// database, the passkey auth service, and the dashboard.Service,
// then serves the API and static frontend. See docs/configuration.md
// for the environment variables that configure it.
package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/dbmigrate"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/alrayyes/forge-dashboard/internal/githubstatus"
	"github.com/alrayyes/forge-dashboard/internal/imagecache"
	"github.com/alrayyes/forge-dashboard/internal/memlimit"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/osv"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/go-webauthn/webauthn/webauthn"
	_ "modernc.org/sqlite"
)

// version is stamped in at build time by goreleaser, from the tag. "dev" is
// what a plain `go build` reports, which is the honest answer for a binary
// built off an unknown tree.
var version = "dev"

// processStart is when this process began, reported to clients so they can
// word a forge that has not answered yet as starting up (#3554).
var processStart = time.Now()

// defaultRefreshInterval was 5 minutes, sized around polling being the
// only way an update ever arrived. Every tracked repo gets a real webhook
// now (#361's own prerequisite), so the poll is a reconciliation safety
// net, not the primary channel — standard webhook-plus-reconciliation-
// polling practice recommends 15-60 minutes for that role, and 20 sits
// in the middle of it (#381).
const defaultRefreshInterval = 20 * time.Minute

// minRefreshInterval is the shortest REFRESH_INTERVAL accepted. Each refresh
// spends forge budget, so a value such as 1ms would drain it, not "refresh
// often". The CI poll covers anything that needs to feel live.
const minRefreshInterval = time.Minute

// resolveRefreshInterval parses v (REFRESH_INTERVAL's raw value) as a Go
// duration. An empty, unparseable, zero or negative value falls back to
// defaultRefreshInterval. A positive value below minRefreshInterval is raised
// to it, since the operator asked for "faster" and the minimum is the nearest
// value that is allowed. Split out from main so this is unit-testable without
// standing up the rest of the process.
func resolveRefreshInterval(v string) time.Duration {
	if v == "" {
		return defaultRefreshInterval
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		slog.Error("invalid REFRESH_INTERVAL, using default", "value", v, "default", defaultRefreshInterval, "error", err)

		return defaultRefreshInterval
	}
	if d <= 0 {
		slog.Error("REFRESH_INTERVAL must be positive, using default", "value", v, "default", defaultRefreshInterval)

		return defaultRefreshInterval
	}
	if d < minRefreshInterval {
		slog.Error("REFRESH_INTERVAL is below the minimum, using the minimum", "value", v, "minimum", minRefreshInterval)

		return minRefreshInterval
	}

	return d
}

// defaultShutdownDrain is how long the server answers /readyz 503 before it
// stops accepting connections, so a router polling that path has taken it
// out of rotation first. Docker's default stop grace is 10s, and Shutdown
// and the request-log flush take up to 5 each after the drain, so the grace
// period needs to be the drain plus 10s.
const defaultShutdownDrain = 5 * time.Second

// requestLogQueueSize is how many request-log rows wait for the single
// writer before a full queue starts dropping them.
const requestLogQueueSize = 256

// shutdownTimeout is how long Shutdown waits for in-flight requests once the
// drain delay is over; a request still running then is cut.
const shutdownTimeout = 5 * time.Second

// resolveShutdownDrain reads SHUTDOWN_DRAIN as a Go duration. Zero turns the
// wait off; empty, invalid or negative falls back to the default.
func resolveShutdownDrain(v string) time.Duration {
	if v == "" {
		return defaultShutdownDrain
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		slog.Error("invalid SHUTDOWN_DRAIN, using default", "value", v, "default", defaultShutdownDrain, "error", err)

		return defaultShutdownDrain
	}
	if d < 0 {
		slog.Error("SHUTDOWN_DRAIN must not be negative, using default; use 0s to skip the wait", "value", v, "default", defaultShutdownDrain)

		return defaultShutdownDrain
	}

	return d
}

// requestLogFlushLimit is how long shutdown waits for queued request-log rows
// to reach the database. It runs after srv.Shutdown has had its own 5s, so the
// stop grace period the docs ask for is SHUTDOWN_DRAIN plus 10 seconds.
const requestLogFlushLimit = 5 * time.Second

func flushRequestLog(w *requestlog.Writer) {
	if !w.CloseWithin(requestLogFlushLimit) {
		slog.Warn("request log: gave up flushing queued rows at shutdown", "limit", requestLogFlushLimit)
	}
}

// drainThenShutdown flips readiness to 503, waits the drain delay so a
// router can notice, and only then shuts the server down. Closing abort ends
// the wait without shutting down, for a server that already stopped.
func drainThenShutdown(abort <-chan struct{}, delay, timeout time.Duration, startDrain func(), shutdown func(context.Context) error) error {
	startDrain()
	select {
	case <-time.After(delay):
	case <-abort:
		return nil
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	return shutdown(shutdownCtx)
}

// defaultCIPollInterval is dashboard.PollCI's own ticker cadence
// (#177): Forgejo has no commit status webhook
// event, so a status posted there triggers no scoped refresh and would
// otherwise wait out the full
// REFRESH_INTERVAL. A minute is short enough to feel live without
// spending real API budget: PollCI only ever touches repos with an
// open, CI-pending pull request, not every tracked one.
const defaultCIPollInterval = 1 * time.Minute

// minCIPollInterval is the shortest non-zero CI_POLL_INTERVAL accepted. Each
// tick spends forge budget on every repo with a pending check, so a value such
// as 1ms would drain it.
const minCIPollInterval = 10 * time.Second

// closedIssuesPollInterval is how often the issues closed in the last 90 days
// are read again. A read costs one request per 20 repos and asks only for what
// changed since the last one, so a quarter of an hour is cheap and keeps the
// list fresh enough for a page that shows days, not minutes.
const closedIssuesPollInterval = 15 * time.Minute

// closedPullsPollInterval is closedIssuesPollInterval for pull requests. A
// close also arrives by webhook where one is set up, so the poll is the
// backstop.
const closedPullsPollInterval = 15 * time.Minute

// releaseBackfillInterval is how often a repository whose releases are to be
// read is looked for: one never read, one that failed, or one not listed for
// dashboard.ListRereadAfter.
const releaseBackfillInterval = 5 * time.Minute

// milestoneBackfillInterval is how often a repository whose milestones are to
// be read is looked for: one never read, stale, or not listed for
// dashboard.ListRereadAfter, an hour on Forgejo.
const milestoneBackfillInterval = 5 * time.Minute

// scheduleCollectInterval is how often scheduled workflows and their last runs
// are read.
const scheduleCollectInterval = 5 * time.Minute

// resolveCIPollInterval is resolveRefreshInterval's counterpart for
// CI_POLL_INTERVAL. An empty, unparseable or negative value falls back to the
// default. "0s" is a real zero, not an error: it turns the poll off
// (Service.SetCIPollInterval treats zero as "off"). A positive value below
// minCIPollInterval is raised to it.
func resolveCIPollInterval(v string) time.Duration {
	if v == "" {
		return defaultCIPollInterval
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		slog.Error("invalid CI_POLL_INTERVAL, using default", "value", v, "default", defaultCIPollInterval, "error", err)

		return defaultCIPollInterval
	}
	if d < 0 {
		slog.Error("CI_POLL_INTERVAL must not be negative, using default; use 0s to turn the poll off", "value", v, "default", defaultCIPollInterval)

		return defaultCIPollInterval
	}
	if d > 0 && d < minCIPollInterval {
		slog.Error("CI_POLL_INTERVAL is below the minimum, using the minimum", "value", v, "minimum", minCIPollInterval)

		return minCIPollInterval
	}

	return d
}

// resolveWebhookMinInterval reads WEBHOOK_MIN_INTERVAL, the least time between
// two webhook-driven refreshes of one repo. Empty means the default and "0s" is
// a real zero that turns the throttle off. Unlike the intervals above, a value
// that does not parse, or is negative, is an error that stops the start: a
// throttle quietly set to something else than the operator asked for is the
// kind of mistake that only shows up as a forge under load.
func resolveWebhookMinInterval(v string) (time.Duration, error) {
	if v == "" {
		return dashboard.DefaultWebhookMinInterval, nil
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		return 0, fmt.Errorf("invalid WEBHOOK_MIN_INTERVAL %q (want a duration such as 30s, or 0s to turn it off): %w", v, err)
	}
	if d < 0 {
		return 0, fmt.Errorf("%w: WEBHOOK_MIN_INTERVAL %q (use 0s to turn the throttle off)", errNegativeInterval, v)
	}

	return d, nil
}

// resolveIdleAfter reads IDLE_AFTER, how long nothing may have used the
// dashboard before its scheduled refresh rests. Empty means the default and
// "0s" is a real zero that turns idle mode off. A value that does not parse,
// or is negative, is logged and replaced by the default, like every other
// interval setting: a typo must not stop a running instance from restarting.
func resolveIdleAfter(v string) time.Duration {
	if v == "" {
		return dashboard.DefaultIdleAfter
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		slog.Error("invalid IDLE_AFTER, using default", "value", v, "default", dashboard.DefaultIdleAfter, "error", err)

		return dashboard.DefaultIdleAfter
	}
	if d < 0 {
		slog.Error("IDLE_AFTER must not be negative, using default; use 0s to turn idle mode off", "value", v, "default", dashboard.DefaultIdleAfter)

		return dashboard.DefaultIdleAfter
	}

	return d
}

func main() {
	// Checked before configureLogging/run: the container's own HEALTHCHECK
	// execs this binary with "healthcheck" as its only argument, and needs
	// nothing else this process would otherwise set up (no database, no
	// auth service) - just a fast, self-contained answer.
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		if err := runHealthcheck(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}

		return
	}

	configureLogging()
	// First line of the log: an OOM loop shows up here, in `docker logs`, and
	// not only in the kernel log (#3554).
	slog.Info("memory", memlimit.Apply().Attrs()...)

	// Operator recovery: runs against the database and exits, no server.
	if len(os.Args) > 1 && os.Args[1] == "reset-passkeys" {
		if err := runResetPasskeys(os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}

		return
	}

	if err := run(); err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
}

// Startup errors, named so err113 sees static ones and a caller can match them.
var (
	errNegativeInterval      = errors.New("interval must not be negative")
	errEncryptionKeyRequired = errors.New("ENCRYPTION_KEY is required (generate one with `openssl rand -base64 32`)")
)

// errReadyzStatus is runHealthcheck's own sentinel - err113 wants a wrapped
// static error rather than a bare fmt.Errorf built from the status code
// alone.
var errReadyzStatus = errors.New("readyz check failed")

// readyzURL resolves the loopback /readyz URL from ADDR (default ":8080")
// without dialling, so a test can pin the default whatever is listening on
// the machine.
func readyzURL() (string, error) {
	addr := envOr("ADDR", ":8080")

	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		return "", fmt.Errorf("parse addr %q: %w", addr, err)
	}

	return "http://127.0.0.1:" + port + "/readyz", nil
}

// runHealthcheck exists for the container's own HEALTHCHECK: the image is
// distroless (no shell, no curl, no wget), so there's nothing else inside it
// that could exec a probe. Reads the same ADDR this process would otherwise
// serve on and asks its own /readyz over loopback. Readiness, not liveness:
// Docker has one health state, and "healthy" is what Compose's
// service_healthy and the deploy pipeline act on, so it has to mean "can
// serve", not just "started". /healthz stays the cheap liveness answer.
func runHealthcheck() error {
	url, err := readyzURL()
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return fmt.Errorf("build request: %w", err)
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return fmt.Errorf("request /readyz: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: /readyz returned %d", errReadyzStatus, resp.StatusCode)
	}

	return nil
}

// run holds everything main used to, restructured to return an error
// instead of calling os.Exit directly — os.Exit skips every deferred
// call on the way out (gocritic's exitAfterDefer), which would have
// silently dropped the signal-context cancellation and, on any startup
// error past dashboard.NewService, its own Stop too. Returning lets every
// defer here run before main decides whether to exit non-zero.
//
//nolint:funlen // start-up reads top to bottom; each step is one call, which splitting would only scatter
func run() error {
	addr := envOr("ADDR", ":8080")
	refreshInterval, ciPollInterval := resolveIntervals()
	webhookMinInterval, err := resolveWebhookMinInterval(os.Getenv("WEBHOOK_MIN_INTERVAL"))
	if err != nil {
		return err
	}
	eventLimits, err := resolveServerEventLimits(os.Getenv("SERVER_EVENTS_RETENTION"), os.Getenv("SERVER_EVENTS_MAX_ROWS"))
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	db, err := openUpgradedDatabase(ctx)
	if err != nil {
		return err
	}

	authService, authStore, err := buildAuth(ctx, db)
	if err != nil {
		return fmt.Errorf("auth setup failed: %w", err)
	}
	// A hold on setup doesn't outlive the server it was taken on.
	if err := authStore.ClearSetupHold(ctx); err != nil {
		return fmt.Errorf("auth setup failed: %w", err)
	}

	settingsStore, err := buildStores(ctx, db)
	if err != nil {
		return err
	}

	eventsCtx, flushEvents := eventsLifetime(ctx)
	serverEvents, serverEventLog, err := buildServerEvents(eventsCtx, db, eventLimits, processStart)
	if err != nil {
		return err
	}

	keepGitHubAnswersAcrossRestarts(settingsStore)

	warnIgnoredGitHubAppEnv(os.Getenv)

	githubApp, err := startGitHubApp(ctx, settingsStore)
	if err != nil {
		return err
	}

	warnIgnoredForgejoOAuthEnv(os.Getenv)

	if err := dropServerClientForgejoLink(ctx, settingsStore); err != nil {
		return err
	}

	closedIssues := &dashboard.ClosedIssues{}
	service := newService(settingsStore, refreshInterval, ciPollInterval)
	service.SetClosedIssues(closedIssues, closedIssuesPollInterval)
	closedPulls := &dashboard.ClosedPullRequests{}
	service.SetClosedPullRequests(closedPulls, closedPullsPollInterval)
	service.SetReleases(settingsStore, releaseBackfillInterval)
	service.SetMilestones(settingsStore, milestoneBackfillInterval)
	service.SetSchedules(settingsStore, scheduleCollectInterval)
	service.SetWebhookMinInterval(webhookMinInterval)
	// One marker for the API and the background merges, so they see each other.
	merges := &dashboard.MergesInFlight{}
	service.SetMergesInFlight(merges)
	service.SetRefreshFailureRecorder(refreshFailureEvents{serverEvents})
	service.SetHookFailureRecorder(hookFailureEvents{serverEvents})
	service.SetHeldRefreshRecorder(heldRefreshEvents{serverEvents})
	pushService := push.NewService(settingsStore, push.WebPush{Subject: envOr("RP_ORIGIN", "http://localhost:8080")}, push.GenerateVAPID)
	wirePushTriggers(service, branchStatusEvents{serverEvents}, pushService)
	service.SetAutomationWriteRecorder(automationWriteEvents{serverEvents})
	service.SetScheduledMergeRecorder(scheduledMergeEvents{serverEvents})
	defer service.Stop()

	// One writer for every request-log row (#902). On the way out it flushes
	// what's queued, but only for so long: a locked database must not hold the
	// stop past the container's grace period.
	requestLogWriter := requestlog.NewWriter(authStore, requestLogQueueSize)
	defer flushRequestLog(requestLogWriter)

	authLimiter, trustedProxies, err := resolveAuthLimit(os.Getenv("TRUSTED_PROXIES"), authLimitEnabled)
	if err != nil {
		return err
	}

	var drain api.Drain
	drain.OnStart(func() { recordDraining(ctx, serverEvents, version) })
	deps := api.Deps{
		Push:               pushService,
		ScheduledRuns:      newScheduledRunNotify(settingsStore, pushService),
		Drain:              &drain,
		Version:            version,
		AuthService:        authService,
		AuthStore:          authStore,
		AuthLimiter:        authLimiter,
		TrustedProxies:     trustedProxies,
		SettingsStore:      settingsStore,
		ServerEvents:       serverEvents,
		ServerEventLog:     serverEventLog,
		Service:            service,
		MergesInFlight:     merges,
		Database:           schemaPinger{db: db},
		Dashboard:          service,
		APIStats:           apistats.New(),
		ClosedIssues:       closedIssues,
		ClosedPullRequests: closedPulls,
		AppContext:         ctx,
		StartedAt:          processStart,
		// Whether avatars on Gravatar and Libravatar are left alone.
		FederatedAvatarsOff: federatedAvatarsOff(os.Getenv("FEDERATED_AVATARS"), slog.Default()),
		// The env var buildAuth already requires for WebAuthn's RPOrigins; see
		// Deps.PublicOrigin.
		PublicOrigin: envOr("RP_ORIGIN", "http://localhost:8080"),
		// Resized thumbnails kept on disk behind the memory cache. It never
		// fails the start: an unusable directory leaves it off, after a warning.
		ImageDiskCache: imagecache.Open(resolveImageCache(
			os.Getenv("IMAGE_CACHE_DIR"), os.Getenv("IMAGE_CACHE_MAX_MB"), os.Getenv("IMAGE_CACHE_TTL"), databasePath())),
	}
	// Forgejo links with a public client the owner names on the setup page.
	deps.ForgejoOAuth = oauth.NewForgejo(ctx,
		strings.TrimSuffix(deps.PublicOrigin, "/")+"/api/v1/connections/forgejo/callback", settingsStore)
	deps.ForgejoOAuth.UseClientStore(settingsStore)
	// The GitHub App's own OAuth client, for linking a GitHub account. Without
	// both values the connection is simply not offered.
	deps.GitHubOAuth = oauth.NewGitHub(ctx,
		githubApp.ClientID, githubApp.ClientSecret,
		strings.TrimSuffix(deps.PublicOrigin, "/")+"/api/v1/connections/github/callback", settingsStore)
	deps.ForgejoOAuth.SetRenewalRecorder(renewalFailureEvents{serverEvents})
	deps.GitHubOAuth.SetRenewalRecorder(renewalFailureEvents{serverEvents})
	// Read at the time of each request, so a login saved later is seen.
	ownLogin := func(ctx context.Context, forge dashboard.Forge) string {
		return api.OwnLogin(ctx, deps, forge)
	}
	pushService.SetOwnLogins(ownLogin)
	service.SetOwnLogins(ownLogin)
	ownPRs := newOwnPRNotify(settingsStore, pushService, ownLogin)
	deployments := newDeploymentNotify(settingsStore, pushService, processStart)
	service.SetSnapshotObserver(func(snap dashboard.Snapshot) {
		ownPRs.Observe(snap)
		deployments.Observe(snap)
	})
	go ownPRs.Run(ctx)
	go deployments.Run(ctx)
	access := newAccessNotify(pushService)
	settingsStore.OnAccessChange(access.Observe)
	go access.Run(ctx)
	// The reader builds its source at each call, from what deps holds by then.
	deps.Approvals = newApprovalNotify(settingsStore, pushService,
		func(ctx context.Context, forge dashboard.Forge) (dashboard.ApprovalReader, bool) {
			return api.ApprovalReaderFor(ctx, deps, forge)
		})
	appRuntime := newGitHubAppRuntime(settingsStore, githubApp, deps.GitHubOAuth)
	deps.GitHubAppRuntime = appRuntime
	deps.GitHubAppVerifier = githubAppVerifier{inner: github.NewAppVerifier(githubAPIBaseURL)}
	deps.GitHubAppCreator = githubAppCreator{inner: github.NewAppManifests(githubAPIBaseURL)}
	installationReads := actionsBilling{baseURL: githubAPIBaseURL, recorder: requestlog.NewSQLiteRecorder(authStore, requestlog.WithWriter(requestLogWriter)), stats: deps.APIStats}
	deps.ActionsBilling = installationReads
	deps.AccessTokens = accessTokens{installationReads}
	deps.BuildSources = buildSourcesWith(&githubCacheSet{linked: deps.GitHubOAuth, ownBot: appRuntime.ownBot, clientFailures: newAppClientFailures(serverEvents, time.Now)}, authStore, requestLogWriter, appRuntime.app, deps.APIStats, deps.ForgejoOAuth, deps.ScheduledRuns)

	startDashboardAtBoot(ctx, settingsStore, func(c settings.Credentials) []dashboard.Source {
		sources := deps.BuildSources(c)
		for _, source := range sources {
			deployments.connectedAtStart(source.Forge())
		}

		return sources
	}, service)
	startWaitingWatch(ctx, &deps)
	slog.Info("starting", "version", version, "addr", addr, "refreshInterval", refreshInterval, "ciPollInterval", ciPollInterval)

	err = serveRecorded(ctx, serverEvents, version, processStart, func(ctx context.Context) error {
		return listenAndServe(ctx, newServer(addr, deps), &drain)
	})
	flushEvents(serverEvents.Done())

	return err
}

// startWaitingWatch notifies of what only a forge read can tell. It shares what
// it reads with the pages, so call it before the server is built from deps.
func startWaitingWatch(ctx context.Context, deps *api.Deps) {
	deps.RunnerWatch = &dashboard.RunnerWatch{}
	deps.MirrorReads = api.NewMirrorReads()
	deps.NoticeReads = api.NewNoticeReads()
	deps.TokenReads = api.NewTokenReads()
	deps.ReportDelivered = api.NewNudge()
	go api.NewWaitingWatch(*deps).Run(ctx)
}

// resolveIntervals reads how often to refresh everything and how often to poll
// CI, each with its own default.
func resolveIntervals() (refreshInterval, ciPollInterval time.Duration) {
	return resolveRefreshInterval(os.Getenv("REFRESH_INTERVAL")), resolveCIPollInterval(os.Getenv("CI_POLL_INTERVAL"))
}

// newServer is the HTTP server for deps, with the header timeout that keeps a
// slow client from holding a connection open.
func newServer(addr string, deps api.Deps) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           withE2EHooks(api.NewMux(deps), deps),
		ReadHeaderTimeout: 5 * time.Second,
	}
}

// keepGitHubAnswersAcrossRestarts saves the ETags GitHub sent and the webhook
// checks in store, so the first refresh after a restart asks with
// If-None-Match instead of paying for every read again.
func keepGitHubAnswersAcrossRestarts(store *settings.Store) {
	github.SetETagBacking(store)
	github.SetHookCheckStore(store)
}

// newService is the refresh service, with the settings store as its
// list of repos to keep up to date.
func newService(settingsStore *settings.Store, refreshInterval, ciPollInterval time.Duration) *dashboard.Service {
	service := dashboard.NewService(refreshInterval)
	service.SetActivity(dashboard.NewActivity(resolveIdleAfter(os.Getenv("IDLE_AFTER")), nil))
	// Existing app-created webhooks get new events without a click on
	// "Add a webhook" (#1555); same origin the ensure endpoint builds URLs from.
	service.SetWebhookUpgrade(settingsStore, envOr("RP_ORIGIN", "http://localhost:8080"))
	// settingsStore satisfies dashboard.AutoUpdateBranchLister (#365)
	// with its own AutoUpdateBranchRepos/RenovateRebaseLabel methods.
	service.SetAutoUpdateBranchLister(settingsStore)
	service.SetAutoMergeStore(settingsStore)
	service.SetQueuedActionStore(settingsStore)
	service.SetMergeStackJobStore(settingsStore)
	// The last snapshot survives a restart, shown as stale until a refresh lands.
	service.SetSnapshotCache(settingsStore)
	service.SetWebhookSeenStore(settingsStore)
	// Access changes of a repo the board no longer follows are dropped (#8166).
	service.SetAccessChangePruner(settingsStore)
	// Forgejo sends no event for a key, a collaborator or a visibility change,
	// so they are read hourly (#8053).
	service.SetAccessWatch(settingsStore)
	// A hidden pull request is left out of the periodic refresh's reads (#6484).
	service.SetHiddenPullRequests(settingsStore)
	// So does the record of webhook facts, which trust is decided from.
	service.SetFactCountStore(settingsStore)
	service.SetCIPollInterval(ciPollInterval)

	return service
}

// listenAndServe binds srv.Addr and serves it with the production shutdown
// timeout. A signal that arrives while it binds doesn't abort the bind: the
// server starts and stops at once, the same as one that arrives a moment later.
func listenAndServe(ctx context.Context, srv *http.Server, drain *api.Drain) error {
	addr := srv.Addr
	if addr == "" {
		addr = ":http" // what http.Server.ListenAndServe falls back to
	}
	ln, err := (&net.ListenConfig{}).Listen(context.WithoutCancel(ctx), "tcp", addr)
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}

	return serve(ctx, srv, ln, drain, shutdownTimeout, drain.StopStreams)
}

// serve runs srv on ln until ctx is cancelled, then drains readiness, ends
// the open event streams (stopStreams, which runs as Shutdown begins), and
// waits up to timeout for the rest. A server that is still busy then is
// closed. It answers whatever stopped the server that wasn't that shutdown.
func serve(ctx context.Context, srv *http.Server, ln net.Listener, drain *api.Drain, timeout time.Duration, stopStreams func()) error {
	if stopStreams != nil {
		srv.RegisterOnShutdown(stopStreams)
	}

	serveDone := make(chan struct{})
	shutdownDone := make(chan struct{})
	go func() {
		defer close(shutdownDone)
		select {
		case <-ctx.Done():
		case <-serveDone:
			return
		}
		if err := drainThenShutdown(serveDone, resolveShutdownDrain(os.Getenv("SHUTDOWN_DRAIN")), timeout, drain.Start, srv.Shutdown); err != nil {
			slog.Error("shutdown", "error", err)
			if err := srv.Close(); err != nil {
				slog.Error("close after shutdown", "error", err)
			}
		}
	}()

	err := srv.Serve(ln)
	close(serveDone)
	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("server stopped: %w", err)
	}
	<-shutdownDone

	return nil
}

// buildGitHubSource picks what reads GitHub for this user (#620): the App's
// installations, else the linked account.
//
// github.Client implements dashboard.Source itself (GraphQL, one request
// per refresh) rather than going through GenericSource's
// one-REST-call-per-repo model.
//
// bodies, when not nil, is the rendered-body cache every client shares (#3682).
//
// baseURL is always "" (the real GitHub API) from buildSources;
// it's a parameter purely so a test can override it, the same testability
// NewClient/NewAppClient's own baseURL parameters already provide.
func buildGitHubSource(c settings.Credentials, githubAppID int64, githubAppPrivateKey []byte, baseURL string, recorder requestlog.Recorder, stats *apistats.Counters, shared githubShared) dashboard.Source {
	ids := c.GitHubAppInstallationIDs
	appConnected := githubAppID != 0 && len(ids) > 0
	if appConnected {
		if src := buildAppSource(c, ids, githubAppID, githubAppPrivateKey, baseURL, recorder, stats, shared); src != nil {
			return src
		}
	}

	// An App in use with no installation is "GitHub isn't connected": the
	// signed-in account's token reaches only what an installation does, and a
	// source on it would bring back rows saved under it before the App was
	// installed, shown as stale for good (#8407).
	if githubAppID != 0 && len(ids) == 0 {
		return nil
	}

	if linked := linkedGitHubClient(shared, baseURL, recorder, stats, c); linked != nil {
		return linked
	}

	if appConnected {
		// The App branch above failed and there's nothing to fall back to
		// — surface it as a real forge-health error rather than silently
		// never adding a GitHub source at all.
		return github.NewUnreachableClient(fmt.Sprintf("github: app installation %d failed and no account is connected to read with instead", ids[0]))
	}

	return nil
}

// linkedGitHubClient is the client for a linked GitHub account, or nil when
// none is linked. It is what reads when no installation does (#4576): the
// token is the user's, renewed by the connection.
func linkedGitHubClient(shared githubShared, baseURL string, recorder requestlog.Recorder, stats *apistats.Counters, c settings.Credentials) *github.Client {
	if shared.linked == nil {
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	bearer, ok := shared.linked.Bearer(ctx)
	if !ok {
		return nil
	}

	// The label needs the login, which the link already read and keeps in
	// memory. Only the first build after a restart makes a request for it.
	login := shared.linked.Login(ctx)
	client := github.NewBearerClient(bearer, login, baseURL, recorder)
	client.SetStats(stats, apistats.LinkedAccountCredential(login))
	shared.apply(client)
	if c.WebhookToken != "" {
		client.SetWebhookPath("/api/webhooks/github/" + c.WebhookToken)
	}

	return client
}

// buildAppSource reads each installation with its own token. One installation
// is a plain client; two or more are members of a composite source (#4586).
// An installation whose client cannot be built is logged and left out, and the
// rest still read. It is nil when none could be built.
func buildAppSource(c settings.Credentials, ids []int64, appID int64, key []byte, baseURL string, recorder requestlog.Recorder, stats *apistats.Counters, shared githubShared) dashboard.Source {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	linked, _ := shared.linked.Bearer(ctx)

	var members []github.Member
	for _, id := range ids {
		client, err := github.NewAppClient(appID, id, key, baseURL, recorder)
		if err != nil {
			slog.Error("github app installation client failed", "installationId", id, "error", err)
			shared.clientFailures.record(ctx)

			continue
		}
		if c.WebhookToken != "" {
			client.SetWebhookPath("/api/webhooks/github/" + c.WebhookToken)
		}
		// Dependabot ignores GitHub Apps, so its commands go out as the
		// linked account (#666, #6270).
		if linked != nil {
			client.SetCommandBearer(linked)
		}
		client.SetStats(stats, apistats.AppCredential(id))
		shared.apply(client)
		if shared.visible != nil {
			client.SetVisibleRepos(shared.visible.forInstallation(id))
		}
		members = append(members, github.Member{ID: id, Source: client})
	}

	switch len(members) {
	case 0:
		return nil
	case 1:
		if client, ok := members[0].Source.(*github.Client); ok {
			client.SetRouteMemory(shared.routes)

			return client
		}
	}

	return github.NewMultiWithMemory(members, shared.routes)
}

// githubShared is what every GitHub client one settings load builds shares:
// the rendered-body cache, the advisory cache, the record of which commits have
// statuses and the status page reader. Any
// of them may be nil (tests). It goes to every installation's client, so a
// composite source reads the same caches as a single one.
type githubShared struct {
	bodies     *github.RenderedBodyCache
	advisories *github.AdvisoryCache
	heads      *github.HeadChecksCache
	status     dashboard.ProviderStatusSource
	statuses   *github.StatusPresenceCache
	// linked is the linked GitHub account, and visible what it can read per
	// installation (#4576). Both are nil without a GitHub App OAuth client.
	linked  *oauth.GitHub
	visible *visibleRepos
	// routes remembers which installation reported each repo, so the Multi a
	// request builds routes a repo like the one the poller built.
	routes *github.RouteMemory
	// ownBot is this app's own bot login, whose auto-merge is a person's click.
	ownBot string
	// appInUse is whether a GitHub App is configured at all.
	appInUse bool
	// clientFailures records an installation client that cannot be built. Nil
	// records nothing.
	clientFailures *appClientFailures
}

func (g githubShared) apply(client *github.Client) {
	shareBodies(client, g.bodies)
	if g.advisories != nil {
		client.ShareAdvisoryCache(g.advisories)
	}
	if g.heads != nil {
		client.ShareHeadChecksCache(g.heads)
	}
	client.SetOwnBot(g.ownBot, g.appInUse)
	client.ReadDeployments()
	if g.status != nil {
		client.SetStatusChecker(g.status)
	}
	if g.statuses != nil {
		client.ShareStatusPresenceCache(g.statuses)
	}
}

// shareBodies puts client on the shared rendered-body cache, if there is one.
func shareBodies(client *github.Client, bodies *github.RenderedBodyCache) {
	if bodies != nil {
		client.ShareRenderedBodyCache(bodies)
	}
}

// githubAPIBaseURL is "" (the real GitHub API) outside a test, which points it
// at a local server so buildSources itself can be exercised.
var githubAPIBaseURL = ""

// githubStatusURL is GitHub's public status page. A variable so a test can
// point it at a local server.
var githubStatusURL = githubstatus.BaseURL

// buildSources returns the dashboard.Source builder Deps.BuildSources
// needs, a closure over authStore so every forge client it builds records its
// requests in the request log.
//
//nolint:unparam // the tests build with no request-log writer; main builds through buildSourcesFor.
func buildSources(authStore *auth.Store, requestLogWriter *requestlog.Writer, githubAppID int64, githubAppPrivateKey []byte, stats *apistats.Counters, linked *oauth.Forgejo, linkedGitHub *oauth.GitHub) func(c settings.Credentials) []dashboard.Source {
	return buildSourcesFor(authStore, requestLogWriter, func() (int64, []byte) { return githubAppID, githubAppPrivateKey }, stats, linked, linkedGitHub)
}

// githubCaches is everything the GitHub clients one closure builds share. It
// belongs to one GitHub App: what another App's reads left in it must not be
// served to this one.
type githubCaches struct {
	appID      int64
	bodies     *github.RenderedBodyCache
	advisories *github.AdvisoryCache
	heads      *github.HeadChecksCache
	statuses   *github.StatusPresenceCache
	visible    *visibleRepos
	routes     *github.RouteMemory
}

// githubCacheSet hands out the caches of the GitHub App in use, and new ones
// the moment the App's ID changes.
type githubCacheSet struct {
	linked *oauth.GitHub
	// ownBot reads the slug of the App in use now and whether one is; nil means
	// no App.
	ownBot func() (slug string, appInUse bool)
	// clientFailures is given to every build, so it coalesces across them.
	clientFailures *appClientFailures

	mu     sync.Mutex
	caches *githubCaches
}

func (c *githubCacheSet) ownBotNow() (string, bool) {
	if c.ownBot == nil {
		return "", false
	}

	return c.ownBot()
}

func (c *githubCacheSet) forApp(appID int64) *githubCaches {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.caches != nil && c.caches.appID == appID {
		return c.caches
	}

	c.caches = &githubCaches{
		appID: appID,
		// The GitHub bodies the image route reads: a client lives for one
		// request, so a cache on it would never hit (#3682).
		bodies: github.NewRenderedBodyCache(),
		// The advisory counts and lists, so the advisories dialog finds the
		// list a refresh had just read.
		advisories: github.NewAdvisoryCache(),
		// What each head commit's checks said, so a head is read once while
		// its counts stand.
		heads: github.NewHeadChecksCache(),
		// Which commits have statuses: a poll's client learns it, and the
		// checks list's client reads it (#5101).
		statuses: github.NewStatusPresenceCache(),
		// Which installation reported each repo, so a source built for one
		// request routes as the polling one does.
		routes: github.NewRouteMemory(),
	}
	// What the linked GitHub account can read, so a poll doesn't ask for it
	// every few seconds.
	if c.linked != nil {
		c.caches.visible = newVisibleRepos(c.linked)
	}

	return c.caches
}

// buildSourcesFor is buildSources with the GitHub App read on every build, so
// a saved or removed App applies to the next one with no restart. The caches
// start over when the App's ID changes (#5337).
func buildSourcesFor(authStore *auth.Store, requestLogWriter *requestlog.Writer, app func() (int64, []byte), stats *apistats.Counters, linked *oauth.Forgejo, linkedGitHub *oauth.GitHub) func(c settings.Credentials) []dashboard.Source {
	return buildSourcesWith(&githubCacheSet{linked: linkedGitHub}, authStore, requestLogWriter, app, stats, linked, nil)
}

// buildSourcesWith is buildSourcesFor with the cache set it resets given, so a
// test can watch it.
func buildSourcesWith(cacheSet *githubCacheSet, authStore *auth.Store, requestLogWriter *requestlog.Writer, app func() (int64, []byte), stats *apistats.Counters, linked *oauth.Forgejo, scheduled dashboard.ScheduledRunRecorder) func(c settings.Credentials) []dashboard.Source {
	linkedGitHub := cacheSet.linked
	scanner := newAdvisoryScanner(os.Getenv("OSV_ADVISORIES"), slog.Default())
	// One cache for every client this closure builds: a login or a settings
	// save builds new clients, and they pick up what the old ones learned.
	advisoryCache := forgejo.NewAdvisoryCache()
	noticeCache := forgejo.NewNoticeCache()
	// One status page reader too, so a burst of failing clients makes one
	// request (#3633).
	status := githubstatus.New(githubStatusURL, nil)

	return func(c settings.Credentials) []dashboard.Source {
		var sources []dashboard.Source
		recorder := requestlog.NewSQLiteRecorder(authStore, requestlog.WithWriter(requestLogWriter))

		githubAppID, githubAppPrivateKey := app()
		gc := cacheSet.forApp(githubAppID)
		ownBot, appInUse := cacheSet.ownBotNow()

		if src := buildGitHubSource(c, githubAppID, githubAppPrivateKey, githubAPIBaseURL, recorder, stats, githubShared{bodies: gc.bodies, advisories: gc.advisories, heads: gc.heads, statuses: gc.statuses, status: status, linked: linkedGitHub, visible: gc.visible, routes: gc.routes, ownBot: ownBot, appInUse: appInUse, clientFailures: cacheSet.clientFailures}); src != nil {
			sources = append(sources, src)
		}

		if src := buildForgejoSource(c, forgejoDeps{recorder: recorder, scanner: scanner, cache: advisoryCache, notices: noticeCache, stats: stats, linked: linked, scheduled: scheduled}); src != nil {
			sources = append(sources, src)
		}

		return sources
	}
}

// forgejoDeps is what buildSources shares across every Forgejo client it makes.
type forgejoDeps struct {
	recorder requestlog.Recorder
	scanner  forgejo.AdvisoryScanner
	cache    *forgejo.AdvisoryCache
	notices  *forgejo.NoticeCache
	stats    *apistats.Counters
	linked   *oauth.Forgejo
	// scheduled keeps the scheduled runs a client's reads see.
	scheduled dashboard.ScheduledRunRecorder
}

// buildForgejoSource is the Forgejo source c asks for, or nil: it takes a
// linked account to read a Forgejo instance.
func buildForgejoSource(c settings.Credentials, d forgejoDeps) dashboard.Source {
	if c.ForgejoURL == "" {
		return nil
	}

	var bearer func() (string, error)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	bearer, _ = d.linked.Bearer(ctx, c.ForgejoURL)
	cancel()

	if bearer == nil {
		return nil
	}

	client := forgejo.NewClient(c.ForgejoURL, "", d.recorder)
	client.SetBearerSource(bearer)
	credential := apistats.TokenCredential("oauth")
	if c.ForgejoAccount != "" {
		credential = apistats.AccountCredential(c.ForgejoAccount)
	}

	client.SetAdvisoryScanner(d.scanner)
	client.SetScheduledRunRecorder(d.scheduled)
	client.ShareAdvisoryCache(d.cache)
	client.ShareNoticeCache(d.notices, c.ForgejoAccount)
	client.SetStats(d.stats, credential)
	if c.WebhookToken != "" {
		client.SetWebhookPath("/api/webhooks/forgejo/" + c.WebhookToken)
	}

	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, dashboard.DefaultMaxConcurrency)
	// Saved rows and delivery times come back only for the instance and the
	// credential they were read with: an account name alone repeats across
	// instances.
	source.SetCredentialLabel(credential + "@" + settings.InstanceIdentity(c.ForgejoURL))

	return source
}

// newAdvisoryScanner returns the OSV client that matches Forgejo lockfiles
// against known advisories, or nil unless OSV_ADVISORIES is on (on, true or 1).
// A value that is neither on nor a plain no (off, false, 0, empty) leaves it
// off and logs a warning, since "yes" or "enabled" says the operator meant on.
// It is off by default: turning it on sends the package names and versions in
// each repo's lockfiles, private repos included, to api.osv.dev; nothing else
// leaves. It is one client for every source, so what it learns about an
// advisory is kept across refreshes. A nil result is a plain nil, not a typed
// one, so the forge client sees no scanner at all.
func newAdvisoryScanner(setting string, log *slog.Logger) forgejo.AdvisoryScanner {
	switch value := strings.ToLower(strings.TrimSpace(setting)); value {
	case "on", "true", "1":
		log.Info("OSV advisories are on: package names and versions from Forgejo lockfiles are sent to api.osv.dev", "host", osv.BaseURL)

		return osv.NewClient(osv.BaseURL, nil)
	case "", "off", "false", "0":
	default:
		log.Warn("OSV_ADVISORIES is not understood, so Forgejo advisories stay off: use on or off", "value", setting)
	}

	return nil
}

// federatedAvatarsOff reports whether FEDERATED_AVATARS keeps the server from
// fetching avatars on Gravatar and Libravatar. They are fetched when it is
// unset, on, true or 1. A value that is neither that nor a plain no (off,
// false, 0) was still meant to change something, so it also turns them off, and
// logs a warning.
func federatedAvatarsOff(setting string, log *slog.Logger) bool {
	switch strings.ToLower(strings.TrimSpace(setting)) {
	case "", "on", "true", "1":
		return false
	case "off", "false", "0":
	default:
		log.Warn("FEDERATED_AVATARS is not understood, so Gravatar and Libravatar avatars are off: use on or off", "value", setting)
	}

	return true
}

// schemaPinger is /readyz's database check: the connection answers and the
// tables the app reads on every request exist. The Init calls in run have
// already created them by the time the listener is up, so a failure here
// means the file went away or broke underneath a running process.
type schemaPinger struct{ db *sql.DB }

func (p schemaPinger) PingContext(ctx context.Context) error {
	if err := p.db.PingContext(ctx); err != nil {
		return fmt.Errorf("ping: %w", err)
	}

	var one int
	err := p.db.QueryRowContext(ctx, "SELECT 1 FROM users LIMIT 1").Scan(&one)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("schema probe: %w", err)
	}

	return nil
}

// openDatabase opens (creating the containing directory if needed) the
// one SQLite file both auth and settings persist to.
//
// _busy_timeout and _journal_mode=WAL matter here specifically because
// this file sees concurrent writers from goroutines handling different
// requests at once — without a busy_timeout, SQLite's default is to fail
// a write immediately with SQLITE_BUSY ("database is locked") the moment
// it can't get the lock, rather than wait for the other writer to finish.
// Confirmed live: forge-dashboard#82.
func openDatabase() (*sql.DB, error) {
	dbPath := databasePath()
	if dir := filepath.Dir(dbPath); dir != "." {
		if err := os.MkdirAll(dir, 0o750); err != nil {
			return nil, fmt.Errorf("create database directory: %w", err)
		}
	}

	db, err := sql.Open("sqlite", dbdsn.For(dbPath))
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	dbdsn.Configure(db)

	return db, nil
}

// databasePath is where the SQLite file lives.
func databasePath() string {
	return envOr("DB_PATH", "/data/forge-dashboard.db")
}

// oldestUpgradable is the oldest release whose database this one opens.
const oldestUpgradable = "v20.0.0"

// migrationSteps are every schema step. A step's position is its version
// number, so an entry is only ever appended and a number is never reused. The
// first five ran in releases up to oldestUpgradable and are empty slots now.
func migrationSteps() []dbmigrate.Step {
	removed := dbmigrate.Removed(oldestUpgradable)

	return []dbmigrate.Step{removed, removed, removed, removed, removed, dropSavedGitHubToken}
}

// dropSavedGitHubToken erases the personal access token an earlier release let
// the owner save to post Dependabot commands. The linked account does that now,
// and the column held a secret nothing reads, so it goes rather than being blanked.
var dropSavedGitHubToken = dbmigrate.Step{
	Name:   "drop the saved GitHub token",
	Tables: []string{"settings"},
	Run: func(ctx context.Context, tx dbmigrate.Tx) error {
		// Blanked first, so the sealed value is overwritten in its page, not
		// only left unreferenced by the column going.
		for _, stmt := range []string{
			`UPDATE settings SET github_token = ''`,
			`ALTER TABLE settings DROP COLUMN github_token`,
		} {
			if _, err := tx.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("drop saved github token: %w", err)
			}
		}

		return nil
	},
}

// openUpgradedDatabase opens the database and brings its schema up to date
// before anything else touches it. The migration has to come first: a store's
// Init creates tables in the current shape, and on an old database that would
// sit next to tables of the old one. A fresh database needs no migration and is
// stamped current. A database too old to upgrade is refused with nothing
// written. A failure stops the start: a step is atomic and follows a backup, so
// the file is as it was, and running on in the old shape would break every
// store.
func openUpgradedDatabase(ctx context.Context) (*sql.DB, error) {
	db, err := openDatabase()
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	if _, err := dbmigrate.Run(ctx, db, databasePath(), migrationSteps(), slog.Default()); err != nil {
		_ = db.Close()

		return nil, fmt.Errorf("upgrade database: %w", err)
	}

	return db, nil
}

// buildAuth wires up the WebAuthn relying party from the environment.
// RP_ID and RP_ORIGIN default to a plain local dev run; a real deployment
// behind a real domain has to set both, or every registered passkey will
// be scoped to "localhost" and refuse to work there.
func buildAuth(ctx context.Context, db *sql.DB) (*auth.Service, *auth.Store, error) {
	store := auth.NewStore(db)
	if err := store.Init(ctx); err != nil {
		return nil, nil, fmt.Errorf("init auth store: %w", err)
	}

	rpID := envOr("RP_ID", "localhost")
	rpOrigin := envOr("RP_ORIGIN", "http://localhost:8080")
	wa, err := webauthn.New(&webauthn.Config{
		RPID:          rpID,
		RPDisplayName: "Forge Board",
		RPOrigins:     []string{rpOrigin},
	})
	if err != nil {
		return nil, nil, fmt.Errorf("configure webauthn relying party: %w", err)
	}

	return auth.NewService(wa, store), store, nil
}

// buildStores opens the settings store on db and creates its tables.
func buildStores(ctx context.Context, db *sql.DB) (*settings.Store, error) {
	settingsStore, err := buildSettingsStore(ctx, db)
	if err != nil {
		return nil, fmt.Errorf("settings setup failed: %w", err)
	}

	return settingsStore, nil
}

// buildSettingsStore requires a real ENCRYPTION_KEY — a service about to
// hold real GitHub/Forgejo tokens has to fail loudly at startup rather
// than silently store them in the clear because nobody set one.
func buildSettingsStore(ctx context.Context, db *sql.DB) (*settings.Store, error) {
	key := os.Getenv("ENCRYPTION_KEY")
	if key == "" {
		return nil, errEncryptionKeyRequired
	}

	cipher, err := settings.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("build settings cipher: %w", err)
	}

	store := settings.NewStore(db, cipher)
	if err := store.Init(ctx); err != nil {
		return nil, fmt.Errorf("init settings store: %w", err)
	}

	return store, nil
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}

	return fallback
}

// configureLogging replaces the default slog logger with one honoring
// LOG_LEVEL, so a real production incident (a request-rate burst, a
// refresh that's misbehaving) can be diagnosed from the process's own
// logs instead of reasoning about the code from the outside. Both forge
// clients log a debug line per outbound request — count lines per second
// against real logs to see exactly what a burst looked like, rather than
// only being able to say what the code should do.
func configureLogging() {
	level := slog.LevelInfo
	switch strings.ToLower(os.Getenv("LOG_LEVEL")) {
	case "debug":
		level = slog.LevelDebug
	case "warn":
		level = slog.LevelWarn
	case "error":
		level = slog.LevelError
	}
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: level})))
}
