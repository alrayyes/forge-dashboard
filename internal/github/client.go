// Package github is a client for the pieces of the GitHub API
// forge-dashboard needs: which repositories the credential can write to,
// their open pull requests and issues, and combined CI status per pull
// request. With a token, it talks to GitHub's GraphQL API — one request
// returns everything a REST-based Client used to need one call per
// repo/PR/CI-check for, and GraphQL draws from its own separate rate-limit
// pool rather than the REST budget every other tool on the account shares.
// GraphQL requires authentication for every request, so the
// username-only (public repos, no token) mode still uses REST — a
// fallback path that was never part of the authenticated budget anyway.
package github

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgereply"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
	"github.com/bradleyfalzon/ghinstallation/v2"
	ghsdk "github.com/google/go-github/v75/github"
)

// errRepositoryNotFound is what a GraphQL answer with no repository gives.
var errRepositoryNotFound = errors.New("repository missing from the answer")

// errInvalidTargetURL stands in for url.Parse's error, which quotes the URL and
// so the webhook token.
var errInvalidTargetURL = errors.New("github: invalid webhook target URL")

const defaultBaseURL = "https://api.github.com"

// perPage is the page size used for the REST fallback's paginated list
// calls. 100 is GitHub's maximum.
const perPage = 100

// maxReportedPages bounds the pages of check runs, and again of commit
// statuses, that the required-check settle step follows for one commit. It runs
// on every refresh of a blocked pull request and holds that row until it ends,
// so a commit that thousands of checks report on (a huge matrix, or an
// integration that posts a status per file) must not cost a request per page
// for ever. At perPage results a page that is 1,000 runs and 1,000 statuses,
// well past what a real pipeline reports. Past the cap the answer is unknown:
// the rollup stands and the commit is never marked complete.
const maxReportedPages = 10

// itemsPerRepo bounds how many open pull requests/issues/labels the
// GraphQL query fetches per repository in one page. A repo with more open
// pull requests than this undercounts them rather than paginating a second,
// nested dimension. Issues are paged on: a repo whose own open count is
// higher than its page is read in full on its own (#5424).
const itemsPerRepo = 50

// appRepoBatchSize bounds how many repos' pull requests/issues one
// aliased GraphQL request asks for at once in fetchAppRepos — a GitHub
// App installation token has no "viewer" to hang a single
// repositories(...) connection off of (#625), so that path batches the
// REST-discovered repo list into aliased repository(owner:,name:)
// fields instead of one connection.
const appRepoBatchSize = 20

// Client talks to GitHub, either as an authenticated user (a token,
// GraphQL) or anonymously against one user's public repositories (a
// username, no token, REST — GraphQL allows no anonymous access at all).
// The REST fallback is driven by google/go-github rather than hand-rolled
// requests — same wire calls, typed responses and typed rate-limit errors
// instead of reparsing JSON bodies by hand.
type Client struct {
	httpClient *http.Client
	// wait stands in for time.After between GraphQL retries; nil uses the
	// real timer. Only the package's own tests set it.
	wait       func(time.Duration) <-chan time.Time
	baseURL    string
	graphqlURL string
	// etag is the cache under httpClient, kept so SetStats can put its
	// counter below it. Nil on a client that never makes a request.
	etag *etagTransport
	// stats counts this client's calls (SetStats); nil counts nothing.
	stats *apistats.Counters
	// tallying is set once SetStats put the counting transport in place; only
	// then does a fetch's Spent mean anything.
	tallying        bool
	statsCredential string
	token           string
	username        string
	restClient      *ghsdk.Client
	// logProxy picks the proxy of a log blob download (nil: the environment's);
	// logBlob is the one client those downloads share.
	logProxy    func(*http.Request) (*url.URL, error)
	logBlobMu   sync.Mutex
	logBlob     *http.Client
	webhookPath string
	// ownBotLogin is this app's own bot account, bare slug (SetOwnBot).
	ownBotLogin string
	appInUse    bool
	// status is GitHub's status page; nil asks nothing (#3633).
	status dashboard.ProviderStatusSource

	// restClosed keeps each milestone's closed issue count from the REST
	// fallback's search, by repo and milestone, so the search repeats only
	// when REST's own closed count moves.
	restClosed sync.Map

	// renderedBodies holds items' rendered HTML for a few minutes (#3682).
	renderedBodies *RenderedBodyCache

	// hooks* remember a webhook check GitHub refused for lack of permission
	// (#894), so refreshes don't ask 50 repos the same question every time.
	// hooksDeniedAll is when an app-wide denial was learned (the whole
	// credential can't read hooks); hooksDeniedRepo is per repo (the token
	// can't administer that one). Both expire after hooksDenialTTL, so a
	// permission granted later is noticed. Guarded by hooksMu.
	hooksMu        sync.Mutex
	hooksDeniedAll time.Time
	// ownHookEvents is the event list of the app's own hook on each repo the
	// last check found one on, keyed by full name. A repo with no entry has
	// no confirmed hook. Guarded by hooksMu.
	ownHookEvents map[string][]string
	// hookGaps is when each repo's hook was last seen not to report its
	// changes, or was written. See WebhookGap.
	hookGaps map[string]time.Time
	// ownHookSeen is what the last probe read of that hook, enough for the
	// hourly repair to act without listing the hooks again (#4687). Memory
	// only: after a restart the first repair lists once. Guarded by hooksMu.
	//
	// Two trade-offs, both bounded. A probe whose listing failed leaves the old
	// entry, so the repair can skip a hook that lost an event meanwhile; the
	// entry stops counting after seenHookMaxAge, and the old code read fresh
	// every hour. A probe that read before a PATCH can't overwrite the PATCH's
	// answer: noteOwnHook compares the times the reads were taken.
	ownHookSeen     map[string]seenHook
	seenHookMaxAge  time.Duration
	hooksDeniedRepo map[string]time.Time
	// refusedRepo is the last real refusal verdict per repo, so a poll
	// whose hooks call failed for an unrelated reason doesn't flip it.
	refusedRepo    map[string]bool
	hooksDenialTTL time.Duration
	// hookStore keeps the webhook check results across restarts; see
	// hook_check_persist.go. Guarded by hooksMu apart from the Once.
	hookStore     dashboard.HookCheckStore
	hookRestore   sync.Once
	hookLastSaved map[string]dashboard.HookCheck
	// hookPrunedAt and hookPruneInterval throttle pruneHookChecks.
	hookPrunedAt      time.Time
	hookPruneInterval time.Duration
	// retryWait is how long a repeatable call waits before its one retry
	// after GitHub's own 5xx; zero means the default.
	retryWait time.Duration

	// heavy remembers which repository reads GitHub would not run (#6364).
	heavy heavyRepos

	// requiredChecks backs the "required check hasn't reported yet" rule
	// (#1311).
	requiredChecks requiredChecks
	// workflowNames holds the workflow names a run didn't say itself.
	workflowNames workflowNames
	// upToDate remembers each base branch's up-to-date rule (#3428).
	upToDate dashboard.UpToDateRuleCache
	// linearHistory is each base branch's linear-history rule, for MergeMethod.
	linearHistory dashboard.UpToDateRuleCache

	// headChecks remembers what a head commit's checks said that its counts
	// can't (#5116, #5167).
	headChecks *HeadChecksCache
	// advisories remembers each repo's open dependency advisories for a while.
	advisories *advisoryCache
	// statusPresence remembers which commits a rollup counted no status on.
	statusPresence *StatusPresenceCache
	// log is where the client says what it skipped; nil means slog's default.
	log *slog.Logger

	// appAuthenticated is true for a Client built via NewAppClient — an
	// installation token minted and silently refreshed by the Transport
	// httpClient itself was built with (#620), not a string this Client
	// holds and puts on every request the way token is. Fetch's own
	// dispatch needs this as a second signal for "use GraphQL," since an
	// App-mode Client's token field stays empty for its whole lifetime.
	appAuthenticated bool
	// installationID is the installation an App Client reads through, zero for
	// any other.
	installationID int64
	// routes remembers the repos the installation listed. It is its own until
	// SetRouteMemory shares one, and nil for any other Client.
	routes *RouteMemory

	// userAuth is true for a Client built by NewBearerClient: a linked user's
	// token goes on every request by its transport, and discovery is the
	// viewer's, as with a personal token.
	userAuth bool

	// visibleRepos, when set, narrows an installation's repos to those the
	// linked user can read (#4576). Nil reads everything the installation sees.
	visibleRepos func(context.Context) (map[string]struct{}, error)

	// hooksRestClient is restClient for the hooks endpoints alone. They spend a
	// budget of their own, and go-github keeps one budget per client for
	// everything outside search, refusing calls once it reads as spent (#7839).
	hooksRestClient *ghsdk.Client

	// commentRestClient, when set, posts every comment (CommentPullRequest and
	// CommentIssue) as a real user (#666, #5346): Dependabot ignores "@dependabot" commands from GitHub App
	// accounts whatever permissions the App holds, so an App-mode Client
	// can only send them with a personal token the user saved too. Nil
	// otherwise — a PAT Client's own restClient already is a user.
	commentRestClient *ghsdk.Client

	// commandBearer and commandRestClient, when set, are the linked GitHub
	// user, who posts "@dependabot" commands when no personal token does.
	commandBearer     func() (string, error)
	commandRestClient *ghsdk.Client

	// permanentError, when non-empty, makes every Fetch report this forge
	// as unreachable with this exact reason (#620) — used by
	// NewUnreachableClient for a credential that failed to construct at
	// all (an App installation with no PAT to fall back to), so the
	// failure surfaces as a real forge-health error instead of the
	// source silently never being added.
	permanentError string

	// lastRESTRate is the most recent REST rate-limit budget any REST
	// call this Client made actually reported (#361) — GitHub tracks
	// REST and GraphQL as two independent 5000/hour budgets, and this
	// client spends both (checkWebhooks and every write action are
	// REST, the main repo/PR/issue query is GraphQL), so one shared
	// dashboard.RateLimit read from the GraphQL response alone would be
	// the wrong number for a REST-consuming caller (proactiveActionLockReason
	// in the dashboard's own frontend used to do exactly that). An
	// atomic.Pointer, not a mutex-guarded field: every REST call updates
	// this from its own goroutine (checkWebhooks fans out concurrently
	// per repo), and a fetch only ever reads the latest value once, so
	// there's no multi-field invariant a mutex would need to protect.
	lastRESTRate atomic.Pointer[dashboard.RateLimit]

	// lastGraphQLRate is the GraphQL budget in the headers of the newest
	// response, so a one-repo fetch teaches it too, not only a full one.
	lastGraphQLRate atomic.Pointer[dashboard.RateLimit]

	// issueState tracks the last known open-issue set per repo and when
	// this Client last polled successfully, for the since-filtered
	// reconciliation fetchViaGraphQL runs on every repeat poll (#381) —
	// see issue_reconciliation.go.
	issueState issueState

	// stamps is what the change probe saw of each repo the last time its rows
	// were fetched whole; see incremental.go.
	stamps stampBook

	// recorder persists a request_log entry for every outbound request
	// this Client makes (#482) — always non-nil (NewClient defaults it
	// to requestlog.NoopRecorder{}), so every call site can call it
	// unconditionally.
	recorder requestlog.Recorder
}

// recordRESTRate updates lastRESTRate from rate, ignoring a zero Rate —
// go-github leaves Response.Rate/RateLimitError.Rate at its zero value
// when a response genuinely carried no rate-limit headers at all (some
// error paths), and a zero Limit would otherwise render as "0 of 0
// requests," which reads as exhausted rather than as "not reported."
//
// A Rate naming another budget than "core" is ignored too: GitHub keeps
// search, webhook deliveries and others apart, each far smaller, and one of
// them read as core holds refreshes back for up to an hour.
func (c *Client) recordRESTRate(rate ghsdk.Rate) {
	if rate.Limit == 0 || (rate.Resource != "" && rate.Resource != "core") {
		return
	}
	c.lastRESTRate.Store(&dashboard.RateLimit{
		Limit:     rate.Limit,
		Remaining: rate.Remaining,
		ResetsAt:  rate.Reset.Time,
	})
}

// recordRESTHeaders is recordRESTRate for a budget read off a response's
// headers.
func (c *Client) recordRESTHeaders(h http.Header, rl *dashboard.RateLimit) {
	c.recordRESTRate(ghsdk.Rate{
		Limit: rl.Limit, Remaining: rl.Remaining, Reset: ghsdk.Timestamp{Time: rl.ResetsAt},
		Resource: h.Get("X-RateLimit-Resource"),
	})
}

// LatestBudgets implements dashboard.BudgetReporter. One credential reads
// every repo, so it answers the same for each.
func (c *Client) LatestBudgets(_, _ string) (graphQL, rest *dashboard.RateLimit) {
	return c.lastGraphQLRate.Load(), c.lastRESTRate.Load()
}

// NewClient returns a Client. With token set, Fetch queries GraphQL for
// every repo the token can push to, private included. With token empty
// and username set, Fetch falls back to unauthenticated REST and returns
// only username's public repos — there's no "write access" to filter by
// without a credential, so this mode returns everything public GitHub
// already shows anyone.
// baseURL defaults to the real GitHub API; tests override it to point at
// an httptest.Server.
// recorder is variadic, not a plain trailing parameter, purely so every
// existing call site (125+ of them, most in tests) keeps compiling
// unchanged (#482) — pass one to have every outbound request persisted,
// or omit it (or pass nil) to get requestlog.NoopRecorder{}, the same as
// before this parameter existed.
func NewClient(token, username, baseURL string, recorder ...requestlog.Recorder) *Client {
	if baseURL == "" {
		baseURL = defaultBaseURL
	}

	// etagTransport only ever touches a GET, so it's safe to share with
	// graphqlDo's own POST calls on the same httpClient (#381).
	credential := apistats.TokenCredential(token)
	if token == "" {
		credential = apistats.AccountCredential(username)
	}
	etag := newETagTransport(nil, credential)
	httpClient := &http.Client{Timeout: 30 * time.Second, Transport: forgereply.DrainingTransport(etag)}
	newRESTClient := func() *ghsdk.Client {
		c := ghsdk.NewClient(httpClient)
		if token != "" {
			c = c.WithAuthToken(token)
		}
		if u, err := url.Parse(baseURL + "/"); err == nil {
			c.BaseURL = u
		}

		return c
	}

	rec := requestlog.Recorder(requestlog.NoopRecorder{})
	if len(recorder) > 0 && recorder[0] != nil {
		rec = recorder[0]
	}

	return &Client{
		linearHistory:   dashboard.UpToDateRuleCache{TTL: linearHistoryTTL},
		httpClient:      httpClient,
		etag:            etag,
		baseURL:         baseURL,
		graphqlURL:      baseURL + "/graphql",
		token:           token,
		username:        username,
		restClient:      newRESTClient(),
		hooksRestClient: newRESTClient(),
		recorder:        rec,

		renderedBodies: NewRenderedBodyCache(),
		advisories:     NewAdvisoryCache(),
		headChecks:     NewHeadChecksCache(),
		statusPresence: NewStatusPresenceCache(),
	}
}

// ShareRenderedBodyCache makes this Client use cache, so rendered item bodies
// outlive it. A source builder makes a fresh Client per request, and without a
// shared cache none of them would ever hit (#3682).
func (c *Client) ShareRenderedBodyCache(cache *RenderedBodyCache) {
	c.renderedBodies = cache
}

// SetStatusChecker gives this Client GitHub's status page to ask after a failed
// call (#3633). Without one it reports nothing.
func (c *Client) SetStatusChecker(s dashboard.ProviderStatusSource) { c.status = s }

// ProviderStatus is what GitHub's status page reports about the parts the
// dashboard uses. The Aggregator asks only after this Client failed.
func (c *Client) ProviderStatus(ctx context.Context) *dashboard.ProviderStatus {
	if c.status == nil {
		return nil
	}

	return c.status.ProviderStatus(ctx)
}

// ValidateAppPrivateKey confirms privateKeyPEM parses as a usable GitHub
// App private key for appID (#620). Meant to be called once at process
// startup so a malformed GITHUB_APP_PRIVATE_KEY_BASE64 fails loudly there,
// rather than surfacing confusingly the first time some user's Settings
// save needs it. installationID 1 is a throwaway value — this never sends
// a real request, it only exercises ghinstallation's own PEM-parsing step.
func ValidateAppPrivateKey(appID int64, privateKeyPEM []byte) error {
	if _, err := ghinstallation.New(http.DefaultTransport, appID, 1, privateKeyPEM); err != nil {
		return fmt.Errorf("github: invalid app private key: %w", err)
	}

	return nil
}

// NewAppClient returns a Client authenticated as installationID's own
// installation of the GitHub App identified by appID/privateKeyPEM
// (#620) — draws from that installation's own independent rate-limit
// pool rather than the signed-in account's shared budget. Unlike
// NewClient this can fail: ghinstallation.New parses and validates
// privateKeyPEM itself.
//
// The returned Client's httpClient.Transport mints and silently
// refreshes its own installation token on every request, so — unlike a
// token-based Client — this one can be kept and reused for a
// Service/Aggregator's whole lifetime with no rebuild-on-expiry logic
// needed.
func NewAppClient(appID, installationID int64, privateKeyPEM []byte, baseURL string, recorder ...requestlog.Recorder) (*Client, error) {
	if baseURL == "" {
		baseURL = defaultBaseURL
	}

	// etagTransport sits below the installation transport, as in NewClient, and
	// shares entries only with a Client holding the same installation (see its
	// doc comment for the keying).
	// ghinstallation.New wraps it as the *outer* layer: every request's
	// Authorization header is set by the installation-token transport,
	// then handed down to etagTransport for its own GET-caching logic.
	etag := newETagTransport(nil, apistats.AppCredential(installationID))
	transport, err := ghinstallation.New(etag, appID, installationID, privateKeyPEM)
	if err != nil {
		return nil, fmt.Errorf("github: build app installation transport: %w", err)
	}
	transport.BaseURL = baseURL

	httpClient := &http.Client{Timeout: 30 * time.Second, Transport: forgereply.DrainingTransport(transport)}
	newRESTClient := func() *ghsdk.Client {
		c := ghsdk.NewClient(httpClient)
		if u, err := url.Parse(baseURL + "/"); err == nil {
			c.BaseURL = u
		}

		return c
	}

	rec := requestlog.Recorder(requestlog.NoopRecorder{})
	if len(recorder) > 0 && recorder[0] != nil {
		rec = recorder[0]
	}

	return &Client{
		linearHistory:    dashboard.UpToDateRuleCache{TTL: linearHistoryTTL},
		httpClient:       httpClient,
		etag:             etag,
		baseURL:          baseURL,
		graphqlURL:       baseURL + "/graphql",
		restClient:       newRESTClient(),
		hooksRestClient:  newRESTClient(),
		appAuthenticated: true,
		installationID:   installationID,
		routes:           NewRouteMemory(),
		recorder:         rec,
		renderedBodies:   NewRenderedBodyCache(),
		advisories:       NewAdvisoryCache(),
		headChecks:       NewHeadChecksCache(),
		statusPresence:   NewStatusPresenceCache(),
	}, nil
}

// RouteOf says which installation reads owner/name: its own, the only one it
// has. It is what a Multi answers for several, and zero for a Client that is
// not an installation's. learned is true only once the installation has listed
// the repo. The account is not known here.
func (c *Client) RouteOf(owner, name string) (id int64, account string, learned bool) {
	if c.installationID == 0 {
		return 0, "", false
	}
	if c.routes != nil {
		listedBy, ok := c.routes.installation(strings.ToLower(owner + "/" + name))
		learned = ok && listedBy == c.installationID
	}

	return c.installationID, "", learned
}

// SetRouteMemory shares what this installation lists with the Clients built
// beside it: one built for a single request has never fetched. Call it only on
// a Client that is the whole forge; a Multi writes the memory for its members.
func (c *Client) SetRouteMemory(memory *RouteMemory) {
	if memory != nil && c.installationID != 0 {
		c.routes = memory
	}
}

// rememberListed records the repos the installation listed.
func (c *Client) rememberListed(repos []*ghsdk.Repository) {
	if c.routes == nil {
		return
	}
	listed := make(map[string]int64, len(repos))
	for _, r := range repos {
		listed[strings.ToLower(r.GetFullName())] = c.installationID
	}
	c.routes.replace(listed)
}

// SetStats counts every request this client makes in counters, under
// credential (see apistats.Credential*), tagged with the kind and repo the
// request's context carries. Call it right after construction, before the
// client makes a request. Nil counters count nothing.
func (c *Client) SetStats(counters *apistats.Counters, credential string) {
	c.stats = counters
	c.statsCredential = credential
	if c.etag == nil || counters == nil {
		return
	}
	c.tallying = true
	c.etag.wrapBase(func(base http.RoundTripper) http.RoundTripper {
		return apistats.Transport(base, counters, string(dashboard.ForgeGitHub), credential)
	})
}

// NewUnreachableClient returns a Client whose Fetch always reports reason
// as an unreachable GitHub forge (#620) — used when an App installation's
// credentials fail to construct and there's no personal access token to
// fall back to, so the failure surfaces as a real forge-health error
// instead of the GitHub source silently never being added at all.
func NewUnreachableClient(reason string) *Client {
	return &Client{permanentError: reason}
}

// dependabotAppBlockedReason is shown on the Dependabot buttons when the
// credential is a GitHub App with no user to send commands as.
const dependabotAppBlockedReason = "Dependabot ignores commands from GitHub Apps. Connect your GitHub account or save a personal access token in Settings to send them as you."

// SetCommentToken makes every comment (CommentPullRequest and CommentIssue) post with token (a user's
// personal access token) instead of this Client's own credential, so
// Dependabot accepts the command (#666). Only meaningful on an App-mode
// Client; every other request still uses the App.
func (c *Client) SetCommentToken(token string) {
	if token == "" {
		return
	}
	restClient := ghsdk.NewClient(&http.Client{Timeout: 30 * time.Second, Transport: forgereply.DrainingTransport(http.DefaultTransport)}).WithAuthToken(token)
	if u, err := url.Parse(c.baseURL + "/"); err == nil {
		restClient.BaseURL = u
	}
	c.commentRestClient = restClient
}

// SetCommandBearer makes "@dependabot" comments post as the linked GitHub
// user, whose current token bearer yields. A comment token wins over it, and
// every other comment still uses this Client's own credential.
func (c *Client) SetCommandBearer(bearer func() (string, error)) {
	restClient := ghsdk.NewClient(&http.Client{Timeout: 30 * time.Second, Transport: forgereply.DrainingTransport(bearerTransport{base: http.DefaultTransport, bearer: bearer})})
	if u, err := url.Parse(c.baseURL + "/"); err == nil {
		restClient.BaseURL = u
	}
	c.commandBearer, c.commandRestClient = bearer, restClient
}

// DependabotCommandsBlockedReason implements
// dashboard.DependabotCommandBlocker: an App-authenticated Client with no
// comment token and no usable linked user can't make Dependabot listen. Asking
// for the user's token renews an expired one, so a link that can no longer be
// renewed counts as none.
func (c *Client) DependabotCommandsBlockedReason() string {
	if !c.appAuthenticated || c.commentRestClient != nil {
		return ""
	}
	if c.commandBearer != nil {
		if _, err := c.commandBearer(); err == nil {
			return ""
		}
	}

	return dependabotAppBlockedReason
}

// commentClient is who posts body, and whether that is a user's credential
// rather than this Client's own.
func (c *Client) commentClient(body string) (*ghsdk.Client, bool) {
	switch {
	case c.commentRestClient != nil:
		return c.commentRestClient, true
	case c.commandRestClient != nil && strings.HasPrefix(body, "@dependabot "):
		return c.commandRestClient, true
	default:
		return c.restClient, false
	}
}

// recordRequest builds and persists this call's own request_log entry
// via c.recorder — never let a Record failure affect the caller (see
// requestlog.Recorder's own doc comment): logged and otherwise
// swallowed. rl may be nil (the response carried no rate-limit fields).
func (c *Client) recordRequest(ctx context.Context, method, endpoint string, statusCode int, outcome string, rl *dashboard.RateLimit) {
	e := requestlog.Entry{
		LoggedAt:   time.Now().UTC(),
		Forge:      dashboard.ForgeGitHub,
		Method:     method,
		Endpoint:   endpoint,
		StatusCode: statusCode,
		Outcome:    outcome,
	}
	if rl != nil {
		limit, remaining, resetsAt := rl.Limit, rl.Remaining, rl.ResetsAt
		e.RateLimitLimit, e.RateLimitRemaining, e.RateLimitResetsAt = &limit, &remaining, &resetsAt
		if rl.Cost != 0 {
			cost := rl.Cost
			e.RateLimitCost = &cost
		}
	}
	if err := c.recorder.Record(ctx, e); err != nil {
		slog.Warn("could not record outbound request", "forge", dashboard.ForgeGitHub, "error", err)
	}
}

// recordRESTSuccess is recordRequest's counterpart for every successful
// REST call — it also updates lastRESTRate (see recordRESTRate), the
// same rate-limit bookkeeping every REST success already did before
// this existed.
func (c *Client) recordRESTSuccess(ctx context.Context, method, path string, resp *ghsdk.Response) {
	c.recordRESTRate(resp.Rate)
	var rl *dashboard.RateLimit
	if resp.Rate.Limit != 0 {
		rl = &dashboard.RateLimit{Limit: resp.Rate.Limit, Remaining: resp.Rate.Remaining, ResetsAt: resp.Rate.Reset.Time}
	}
	c.recordRequest(ctx, method, path, resp.StatusCode, requestlog.OutcomeSuccess, rl)
}

// Forge implements dashboard.Source.
func (c *Client) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

// SetWebhookPath tells Client the path (not the full URL — see
// dashboard.WebhookTargetsPath) this account's own GitHub webhook
// endpoint lives at, e.g. "/api/webhooks/github/<token>". Left unset,
// HasWebhook always reports false without calling GitHub at all — the
// same "optional, degrades quietly" shape RateLimit's nil pointer
// already uses elsewhere in this codebase.
func (c *Client) SetWebhookPath(path string) {
	c.webhookPath = path
}

// defaultHooksDenialTTL is how long a refused webhook check is remembered.
const defaultHooksDenialTTL = time.Hour

// SetWebhookDenialTTL changes how long a webhook check GitHub refused for
// lack of permission is remembered before it is asked again (#894). The
// default is an hour.
func (c *Client) SetWebhookDenialTTL(d time.Duration) {
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()
	c.hooksDenialTTL = d
}

// defaultSeenHookMaxAge is how long what a probe read is trusted by the hourly
// repair: two of its own intervals, so one missed pass doesn't force a listing
// but a probe that keeps failing does.
const defaultSeenHookMaxAge = 2 * time.Hour

// SetSeenHookMaxAge changes how old a probe's read can be before the repair
// lists the hooks itself (#4687). Zero means the default, two hours. It is
// exported for tests, which live outside the package.
func (c *Client) SetSeenHookMaxAge(d time.Duration) {
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()
	c.seenHookMaxAge = d
}

func (c *Client) hooksTTL() time.Duration {
	if c.hooksDenialTTL > 0 {
		return c.hooksDenialTTL
	}

	return defaultHooksDenialTTL
}

// hooksDeniedEverywhere reports whether an app-wide refusal is still
// remembered, the one that stands for every repo.
func (c *Client) hooksDeniedEverywhere() bool {
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()

	return !c.hooksDeniedAll.IsZero() && time.Since(c.hooksDeniedAll) < c.hooksTTL()
}

// hooksDenied reports whether the check for repo (or every repo) was refused
// recently enough to skip.
func (c *Client) hooksDenied(repo string) bool {
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()

	ttl := c.hooksTTL()
	if !c.hooksDeniedAll.IsZero() && time.Since(c.hooksDeniedAll) < ttl {
		return true
	}
	if at, ok := c.hooksDeniedRepo[repo]; ok {
		if time.Since(at) < ttl {
			return true
		}
		delete(c.hooksDeniedRepo, repo)
	}

	return false
}

// noteHooksDenial remembers a webhook check GitHub refused for lack of
// permission. "Resource not accessible by integration" is the answer to a
// GitHub App without the hooks permission, the same for every repo, so it
// stands for the whole credential. Any other refusal of this kind (a token
// that isn't an admin on the repo) stands for that repo alone. It reports
// whether err was a denial, and whether it was the first of its kind.
func (c *Client) noteHooksDenial(repo string, err error) (denied, firstOfAll bool) {
	clientErr, ok := errors.AsType[*dashboard.ClientError](asClientError(err))
	if !ok || clientErr.Kind != dashboard.ForgeErrorUnauthorized {
		return false, false
	}

	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()

	if isIntegrationRefusal(err) {
		firstOfAll = c.hooksDeniedAll.IsZero() || time.Since(c.hooksDeniedAll) >= c.hooksTTL()
		c.hooksDeniedAll = time.Now()

		return true, firstOfAll
	}
	if c.hooksDeniedRepo == nil {
		c.hooksDeniedRepo = map[string]time.Time{}
	}
	c.hooksDeniedRepo[repo] = time.Now()

	return true, false
}

// HasWebhook implements dashboard.WebhookChecker: does repo owner/name
// already have a webhook whose target URL is this account's own
// webhook endpoint. REST-only — GitHub's GraphQL schema doesn't expose
// webhook configuration — so this is one extra REST call per repo,
// outside GraphQL's own separate rate-limit budget.
func (c *Client) HasWebhook(ctx context.Context, owner, name string) (bool, error) {
	if c.webhookPath == "" {
		return false, nil
	}
	hook, err := c.findOwnHook(ctx, owner, name, c.webhookPath)
	if err != nil {
		return false, err
	}

	return hook != nil, nil
}

// findOwnHook returns the hook among owner/name's own hooks whose target
// URL's path matches wantPath (dashboard.WebhookTargetsPath), or nil if
// none does — shared by HasWebhook (always against c.webhookPath) and
// EnsureWebhook (against whatever path its own targetURL argument
// carries, independent of whether SetWebhookPath was ever called on
// this Client at all).
func (c *Client) findOwnHook(ctx context.Context, owner, name, wantPath string) (*ghsdk.Hook, error) {
	path := fmt.Sprintf("/repos/%s/%s/hooks", owner, name)
	opts := &ghsdk.ListOptions{PerPage: perPage}

	for {
		slog.Debug("github request", "method", http.MethodGet, "url", path)
		hooks, resp, err := c.hooksRestClient.Repositories.ListHooks(ctx, owner, name, opts)
		if err != nil {
			return nil, c.restError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
		for _, h := range hooks {
			if h.Config != nil && dashboard.WebhookTargetsPath(h.Config.GetURL(), wantPath) {
				return h, nil
			}
		}
		if resp.NextPage == 0 {
			break
		}
		opts.Page = resp.NextPage
	}

	return nil, nil
}

// githubWebhookEvents is the event list of the webhook this dashboard creates
// and maintains on each repository. The comment events matter for the "Last
// activity" sort: a comment, or a review, moves an item's updated_at, and
// without one of these the snapshot only learns of it at the next poll
// (#1552). issue_comment covers conversation comments on issues and on pull
// requests alike. pull_request_review_thread fires when a thread is resolved
// or unresolved, which bumps no comment, so the unresolved count would
// otherwise wait for the next poll. The second line is what else a row is
// built from (#5249): the main branch's commit, how far behind a pull request
// is, the latest release, the repository itself, Dependabot alerts and branch
// rules. workflow_run is there for a run held for approval, which has no check
// run to report it. milestone reports a rename, a new due date or a close,
// which no issue delivery does. star and fork move only the row's counts.
// sub_issues moves a parent's progress.
var githubWebhookEvents = []string{
	"pull_request", "issues", "issue_comment", "milestone",
	"pull_request_review", "pull_request_review_comment",
	"pull_request_review_thread",
	"status", "check_run",
	"push", "release", "repository", "dependabot_alert", "secret_scanning_alert", "branch_protection_rule", "repository_ruleset", "workflow_run",
	"star", "fork", "sub_issues",
}

// EnsureWebhook implements dashboard.WebhookManager: create a webhook
// targeting targetURL if owner/name has none yet, or bring an existing
// one (found by matching targetURL's own path, not c.webhookPath — this
// method is self-contained even if SetWebhookPath was never called)
// back to active with the right config rather than creating a second,
// duplicate hook — GitHub, unlike Forgejo, allows several hooks with
// the identical URL, so nothing stops a duplicate except checking first.
//
// It always writes an existing hook, so a changed secret gets replaced. The
// post-refresh pass calls it only for a repo whose snapshot shows no hook, so
// a write there means the snapshot was stale: one idempotent PATCH, after
// which the next refresh sees the hook and leaves the repo to UpgradeWebhook.
func (c *Client) EnsureWebhook(ctx context.Context, owner, name, targetURL, secret string) error {
	u, err := url.Parse(targetURL)
	if err != nil {
		return fmt.Errorf("github: invalid webhook target URL: %w", err)
	}

	existing, err := c.findOwnHook(ctx, owner, name, u.Path)
	if err != nil {
		return c.appAware(asClientError(err))
	}

	hook := ownHook(targetURL, secret)
	if existing != nil {
		_, err = c.editHook(ctx, owner, name, existing.GetID(), hook)

		return err
	}

	path := fmt.Sprintf("/repos/%s/%s/hooks", owner, name)
	slog.Debug("github request", "method", http.MethodPost, "url", path)
	_, resp, err := c.hooksRestClient.Repositories.CreateHook(ctx, owner, name, hook)
	if err != nil {
		return c.appAware(asClientError(c.restError(ctx, http.MethodPost, path, resp, err)))
	}
	c.recordRESTSuccess(ctx, http.MethodPost, path, resp)
	c.hookWritten(owner + "/" + name)

	return nil
}

// appAware gives a permission refusal under an App the text that names the
// App's Webhooks permission instead of the generic "check your token". Only
// GitHub's "not accessible by integration" answer is that refusal: a 401 means
// the credentials themselves were rejected, which isn't a missing permission.
func (c *Client) appAware(err error) error {
	if clientErr, ok := errors.AsType[*dashboard.ClientError](err); ok && c.appAuthenticated &&
		clientErr.Kind == dashboard.ForgeErrorUnauthorized && isIntegrationRefusal(err) {
		clientErr.PermissionMessage = appPermissionMessage
	}

	return err
}

// ownHook is the hook body this app writes: json, active, current events.
func ownHook(targetURL, secret string) *ghsdk.Hook {
	contentType := "json"
	active := true

	return &ghsdk.Hook{
		Config: &ghsdk.HookConfig{
			URL:         &targetURL,
			ContentType: &contentType,
			Secret:      &secret,
		},
		Events: githubWebhookEvents,
		Active: &active,
	}
}

// editHook PATCHes hook id with hook and returns the hook GitHub answers with.
func (c *Client) editHook(ctx context.Context, owner, name string, id int64, hook *ghsdk.Hook) (*ghsdk.Hook, error) {
	path := fmt.Sprintf("/repos/%s/%s/hooks/%d", owner, name, id)
	slog.Debug("github request", "method", http.MethodPatch, "url", path)
	edited, resp, err := c.hooksRestClient.Repositories.EditHook(ctx, owner, name, id, hook)
	if err != nil {
		return nil, c.appAware(asClientError(c.restError(ctx, http.MethodPatch, path, resp, err)))
	}
	c.recordRESTSuccess(ctx, http.MethodPatch, path, resp)
	c.hookWritten(owner + "/" + name)

	return edited, nil
}

// UpgradeWebhook implements dashboard.WebhookUpgrader: a PATCH only when this
// app's hook is switched off or lacks an event it subscribes to now. It never
// creates a hook. It decides from what the last probe read (#4687), and lists
// the hooks itself once when that read can't be used: the repo was never
// probed, the read is older than the max age, the probe looked for another
// path than targetURL's, or the PATCH answered 404 because the hook is gone.
func (c *Client) UpgradeWebhook(ctx context.Context, owner, name, targetURL, secret string) (bool, error) {
	u, err := url.Parse(targetURL)
	if err != nil {
		return false, fmt.Errorf("github: invalid webhook target URL: %w", err)
	}
	fullName := owner + "/" + name
	if seen, known := c.probedHook(fullName, u.Path); known {
		updated, repairErr := c.repairHook(ctx, owner, name, seen, targetURL, secret)
		if !isNotFound(repairErr) {
			return updated, repairErr
		}
		// The hook was deleted, or recreated under a new id, since the probe.
		// Forget it and look once, as the repair did before it reused the probe.
		c.noteOwnHook(fullName, nil, time.Now())
	}
	existing, err := c.findOwnHook(ctx, owner, name, u.Path)
	if err != nil {
		return false, asClientError(err)
	}
	if existing == nil {
		return false, nil
	}

	return c.repairHook(ctx, owner, name,
		seenHook{id: existing.GetID(), active: existing.GetActive(), events: existing.Events}, targetURL, secret)
}

// repairHook PATCHes seen unless it is already switched on and subscribed to
// every event, and remembers the state it left.
func (c *Client) repairHook(ctx context.Context, owner, name string, seen seenHook, targetURL, secret string) (bool, error) {
	if seen.active && dashboard.WebhookCoversEvents(seen.events, githubWebhookEvents) {
		return false, nil
	}
	if err := c.patchOwnHook(ctx, owner, name, seen, targetURL, secret); err != nil {
		return false, err
	}

	return true, nil
}

// patchOwnHook PATCHes seen with this app's hook body and remembers the state
// it left.
func (c *Client) patchOwnHook(ctx context.Context, owner, name string, seen seenHook, targetURL, secret string) error {
	edited, err := c.editHook(ctx, owner, name, seen.id, ownHook(targetURL, secret))
	if err != nil {
		return err
	}
	fullName := owner + "/" + name
	probe := hookProbe{has: true, id: seen.id, active: edited.GetActive(), events: edited.Events, refused: c.lastRefused(fullName)}
	c.noteOwnHook(fullName, &probe, time.Now())
	c.saveHookCheck(fullName, probe)

	return nil
}

// hookWritten notes a gap: a hook the app had to write may not have delivered
// until now.
func (c *Client) hookWritten(fullName string) {
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()
	c.noteHookGap(fullName)
}

// isNotFound reports whether err is a forge's "no such thing" answer.
func isNotFound(err error) bool {
	clientErr, ok := errors.AsType[*dashboard.ClientError](err)

	return ok && clientErr.Kind == dashboard.ForgeErrorNotFound
}

// probedHook is what the last probe read of fullName's own hook, when that
// probe looked for the path the repair wants. Anything else, such as a repo
// not probed since the process started, sends the repair to list the hooks.
func (c *Client) probedHook(fullName, wantPath string) (seenHook, bool) {
	if c.webhookPath == "" || c.webhookPath != wantPath {
		return seenHook{}, false
	}
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()
	seen, ok := c.ownHookSeen[fullName]
	maxAge := cmp.Or(c.seenHookMaxAge, defaultSeenHookMaxAge)

	return seen, ok && time.Since(seen.at) < maxAge
}

// RewriteWebhookSecret implements dashboard.WebhookSecretRewriter: a PATCH of
// this app's hook whatever its state, since GitHub never returns the secret to
// compare. It never creates a hook. Like UpgradeWebhook it starts from what the
// last probe read and lists the hooks once when that can't be used.
func (c *Client) RewriteWebhookSecret(ctx context.Context, owner, name, targetURL, secret string) (bool, error) {
	u, err := url.Parse(targetURL)
	if err != nil {
		// The parse error quotes the URL, which carries the webhook token.
		return false, errInvalidTargetURL
	}
	fullName := owner + "/" + name
	if seen, known := c.probedHook(fullName, u.Path); known {
		err := c.patchOwnHook(ctx, owner, name, seen, targetURL, secret)
		if !isNotFound(err) {
			return err == nil, err
		}
		c.noteOwnHook(fullName, nil, time.Now())
	}
	existing, err := c.findOwnHook(ctx, owner, name, u.Path)
	if err != nil {
		return false, asClientError(err)
	}
	if existing == nil {
		return false, nil
	}
	err = c.patchOwnHook(ctx, owner, name,
		seenHook{id: existing.GetID(), active: existing.GetActive(), events: existing.Events}, targetURL, secret)

	return err == nil, err
}

// MergePullRequest implements dashboard.PullRequestMerger: merges
// owner/name#number using a method the repo actually allows. GitHub's
// merge endpoint defaults to a real merge commit when no MergeMethod is
// given, regardless of the repo's own allow_merge_commit/allow_squash_
// merge/allow_rebase_merge settings — confirmed live, "Merge commits are
// not allowed on this repository" against a squash-only repo — so this
// looks the repo up first and picks one it'll actually accept, the same
// shape forgejo.Client's own DefaultMergeStyle lookup already has.
func (c *Client) MergePullRequest(ctx context.Context, owner, name string, number int, expectedHeadSHA string) error {
	repoPath := fmt.Sprintf("/repos/%s/%s", owner, name)
	slog.Debug("github request", "method", http.MethodGet, "url", repoPath)
	repo, repoResp, err := c.restClient.Repositories.Get(ctx, owner, name)
	if err != nil {
		return asClientError(c.restError(ctx, http.MethodGet, repoPath, repoResp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, repoPath, repoResp)

	path := fmt.Sprintf("/repos/%s/%s/pulls/%d/merge", owner, name, number)
	pr := c.readPullRequest(ctx, owner, name, number)
	// The linear-history rule belongs to the branch the pull request targets,
	// which is not always the default branch (a release branch, a stack
	// parent). A failed lookup falls back to the default branch.
	base := cmp.Or(pr.GetBase().GetRef(), repo.GetDefaultBranch())
	slog.Debug("github request", "method", http.MethodPut, "url", path)
	var commitBody string
	opts := &ghsdk.PullRequestOptions{
		MergeMethod: mergeMethodFor(repo, c.linearHistoryRequired(ctx, owner, name, base)),
		SHA:         expectedHeadSHA,
	}
	if opts.MergeMethod == "squash" && pr != nil {
		// The pull request's own title with its number, which is what GitHub's
		// own squash button writes. Left to itself GitHub follows the repo's
		// setting, and with the usual "commit or pull request title" a stray
		// commit on the branch becomes the subject, and so a release's
		// changelog entry. Without the lookup GitHub chooses: the merge itself
		// shouldn't depend on it.
		opts.CommitTitle = fmt.Sprintf("%s (#%d)", pr.GetTitle(), number)
		// And its description as the body. Given a title alone GitHub writes
		// the body itself: the title again plus a closing line. release-please
		// reads that as a second conventional commit and lists the change twice
		// (#6540). The repo's own PR_BODY setting does not apply once a title
		// is sent.
		commitBody = strings.TrimSpace(pr.GetBody())
		// go-github leaves commit_message out of the request when it is empty
		// unless told not to, and GitHub then writes its own body again.
		opts.DontDefaultIfBlank = true
	}
	_, mergeResp, err := c.restClient.PullRequests.Merge(ctx, owner, name, number, commitBody, opts)
	if err != nil {
		refused := asClientError(c.restError(ctx, http.MethodPut, path, mergeResp, err))
		if c.headMovedSince(ctx, owner, name, number, expectedHeadSHA, err) {
			return fmt.Errorf("%w: %w", dashboard.ErrHeadMoved, refused)
		}

		return refused
	}
	c.recordRESTSuccess(ctx, http.MethodPut, path, mergeResp)

	return nil
}

// headMovedSince says whether a merge pinned to expected was refused because
// the head is another commit. GitHub answers 409 for its own sha check, but
// can refuse on a rule first, so any other refusal reads the head again.
func (c *Client) headMovedSince(ctx context.Context, owner, name string, number int, expected string, mergeErr error) bool {
	if expected == "" {
		return false
	}
	if _, limited := errors.AsType[*ghsdk.RateLimitError](mergeErr); limited {
		return false
	}
	if _, limited := errors.AsType[*ghsdk.AbuseRateLimitError](mergeErr); limited {
		return false
	}
	if refusal, ok := errors.AsType[*ghsdk.ErrorResponse](mergeErr); ok && refusal.Response.StatusCode == http.StatusConflict {
		return true
	}

	return dashboard.HeadMoved(expected, c.readPullRequest(ctx, owner, name, number).GetHead().GetSHA())
}

// readPullRequest reads the pull request a merge is about to land: its title
// and its base branch. A failed lookup answers nil, whose getters read as
// empty, since the merge itself shouldn't depend on it.
func (c *Client) readPullRequest(ctx context.Context, owner, name string, number int) *ghsdk.PullRequest {
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	pr, resp, err := c.restClient.PullRequests.Get(ctx, owner, name, number)
	if err != nil {
		warnUnreadable(ctx, path, resp, err)
		slog.Warn("reading the pull request before a merge failed", "repo", owner+"/"+name, "number", number, "error", err)

		return nil
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)

	return pr
}

// branchUseSkip reports whether an open pull request in the repo has branch as
// its head or its base: a stacked pull request that targets it, or a second
// one raised from it. Closing the branch under either would close that pull
// request. Nil means nothing uses it. A list that fails is a failed deletion,
// so a branch that can't be checked is left alone.
func (c *Client) branchUseSkip(ctx context.Context, owner, name, branch string) *dashboard.BranchDeletion {
	filters := []ghsdk.PullRequestListOptions{
		{State: "open", Head: owner + ":" + branch},
		{State: "open", Base: branch},
	}
	path := fmt.Sprintf("/repos/%s/%s/pulls", owner, name)
	for _, filter := range filters {
		slog.Debug("github request", "method", http.MethodGet, "url", path)
		found, resp, err := c.restClient.PullRequests.List(ctx, owner, name, &filter)
		if err != nil {
			warnUnreadable(ctx, path, resp, err)
			slog.Warn("listing the pull requests that use the branch failed", "repo", owner+"/"+name, "branch", branch, "error", err)

			return &dashboard.BranchDeletion{Outcome: dashboard.BranchDeleteFailed}
		}
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
		if len(found) > 0 {
			return &dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipInUse}
		}
	}

	return nil
}

// DeletePullRequestBranch implements dashboard.PullRequestBranchDeleter. It
// deletes the head branch of a merged pull request, unless that branch is on
// a fork, is the default branch, is protected or is still the head or base of
// another open pull request. A branch GitHub has already removed (its own
// "delete branch on merge" setting) counts as deleted. Every problem is a
// reported outcome, never an error: the merge is done either way.
func (c *Client) DeletePullRequestBranch(ctx context.Context, owner, name string, number int) dashboard.BranchDeletion {
	failed := dashboard.BranchDeletion{Outcome: dashboard.BranchDeleteFailed}
	pr := c.readPullRequest(ctx, owner, name, number)
	if pr == nil {
		return failed
	}
	branch := pr.GetHead().GetRef()
	if pr.GetHead().GetRepo().GetFullName() != owner+"/"+name {
		return dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipFork}
	}
	if branch == "" {
		return failed
	}
	if branch == pr.GetBase().GetRepo().GetDefaultBranch() {
		return dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipDefaultBranch}
	}

	if skip := c.branchUseSkip(ctx, owner, name, branch); skip != nil {
		return *skip
	}

	branchPath := fmt.Sprintf("/repos/%s/%s/branches/%s", owner, name, branch)
	slog.Debug("github request", "method", http.MethodGet, "url", branchPath)
	found, resp, err := c.getBranch(ctx, owner, name, branch)
	switch {
	case resp != nil && resp.StatusCode == http.StatusNotFound:
		return dashboard.BranchDeletion{Outcome: dashboard.BranchDeleted}
	case err != nil:
		slog.Warn("reading the branch before deleting it failed", "repo", owner+"/"+name, "branch", branch,
			"error", c.restError(ctx, http.MethodGet, branchPath, resp, err))

		return failed
	}
	c.recordRESTSuccess(ctx, http.MethodGet, branchPath, resp)
	if found.GetProtected() {
		return dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipProtected}
	}

	refPath := fmt.Sprintf("/repos/%s/%s/git/refs/heads/%s", owner, name, branch)
	slog.Debug("github request", "method", http.MethodDelete, "url", refPath)
	resp, err = c.restClient.Git.DeleteRef(ctx, owner, name, "heads/"+branch)
	switch {
	case isStatus(err, http.StatusNotFound, http.StatusUnprocessableEntity):
		// Gone between the lookup and the delete: the outcome we wanted.
		return dashboard.BranchDeletion{Outcome: dashboard.BranchDeleted}
	case err != nil:
		slog.Warn("deleting the merged branch failed", "repo", owner+"/"+name, "branch", branch, "error", err)

		return failed
	}
	c.recordRESTSuccess(ctx, http.MethodDelete, refPath, resp)

	return dashboard.BranchDeletion{Outcome: dashboard.BranchDeleted}
}

// isStatus reports whether err is a GitHub API error with one of the statuses.
func isStatus(err error, statuses ...int) bool {
	errResp, ok := errors.AsType[*ghsdk.ErrorResponse](err)

	return ok && errResp.Response != nil && slices.Contains(statuses, errResp.Response.StatusCode)
}

// ReadPullRequestState implements dashboard.PullRequestStateReader via
// GitHub's "Get a pull request": merged and state say whether there's
// anything left to merge; mergeable_state says why a merge was refused.
func (c *Client) ReadPullRequestState(ctx context.Context, owner, name string, number int) (dashboard.PullRequestState, error) {
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	pr, resp, err := c.restClient.PullRequests.Get(ctx, owner, name, number)
	if err != nil {
		return dashboard.PullRequestState{}, asClientError(c.restError(ctx, http.MethodGet, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)

	st := dashboard.PullRequestState{
		Merged: pr.GetMerged(),
		Closed: pr.GetState() == "closed",
		Draft:  pr.GetDraft(),
	}
	if st.Merged {
		st.MergedBy = pr.GetMergedBy().GetLogin()
		if pr.MergedAt != nil {
			st.MergedAt = new(pr.GetMergedAt().Time)
		}
	}
	switch pr.GetMergeableState() {
	case "dirty":
		st.Conflicting = true
	case "behind":
		st.Behind = true
	case "blocked":
		st.Blocked = true
	case "unstable":
		st.ChecksFailing = true
	}
	st.ChangesWorkflows = c.changesWorkflowFiles(ctx, owner, name, number)

	return st, nil
}

// changesWorkflowFiles reports whether the pull request touches a file under
// .github/workflows/. It runs only when re-reading after a refusal, and a
// failed lookup answers false, so the refusal keeps its generic message.
func (c *Client) changesWorkflowFiles(ctx context.Context, owner, name string, number int) bool {
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d/files", owner, name, number)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	files, resp, err := c.restClient.PullRequests.ListFiles(ctx, owner, name, number, &ghsdk.ListOptions{PerPage: 100})
	if err != nil {
		warnUnreadable(ctx, path, resp, err)
		slog.Warn("listing changed files after a refusal failed", "repo", owner+"/"+name, "number", number, "error", err)

		return false
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
	for _, f := range files {
		if strings.HasPrefix(f.GetFilename(), ".github/workflows/") {
			return true
		}
	}

	return false
}

// ClosePullRequest implements dashboard.PullRequestCloser: closes
// owner/name#number without merging it, via the same Edit call GitHub's
// own PR-editing endpoint uses for any field change.
func (c *Client) ClosePullRequest(ctx context.Context, owner, name string, number int) error {
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("github request", "method", http.MethodPatch, "url", path)
	state := "closed"
	_, resp, err := c.restClient.PullRequests.Edit(ctx, owner, name, number, &ghsdk.PullRequest{State: &state})
	if err != nil {
		return asClientError(c.restError(ctx, http.MethodPatch, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodPatch, path, resp)

	return nil
}

// ReopenPullRequest implements dashboard.PullRequestReopener: puts a closed
// owner/name#number back to open with the same Edit call ClosePullRequest
// uses. GitHub refuses with a 422 when the head branch was deleted or
// force-pushed since the close, and for a merged pull request.
func (c *Client) ReopenPullRequest(ctx context.Context, owner, name string, number int) error {
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("github request", "method", http.MethodPatch, "url", path)
	state := "open"
	_, resp, err := c.restClient.PullRequests.Edit(ctx, owner, name, number, &ghsdk.PullRequest{State: &state})
	if err != nil {
		return asClientError(c.restError(ctx, http.MethodPatch, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodPatch, path, resp)

	return nil
}

// mergeMethodFor picks a merge method repo actually allows — "merge"
// first (the previous, implicit default) when it's still enabled and the
// base branch doesn't require linear history, then "squash", then
// "rebase". GitHub requires at least one of the three enabled on any
// repo, so this always resolves to something real. With linear history
// required but merge the only method on, merge stays: nothing else is
// on offer, and GitHub's own refusal then says why.
func mergeMethodFor(repo *ghsdk.Repository, linearHistory bool) string {
	return pickMergeMethod(repo.GetAllowMergeCommit(), repo.GetAllowSquashMerge(), repo.GetAllowRebaseMerge(), linearHistory)
}

// pickMergeMethod holds the precedence both lookups share, in REST's
// lowercase spelling.
func pickMergeMethod(merge, squash, rebase, linearHistory bool) string {
	otherAllowed := squash || rebase
	switch {
	case merge && (!linearHistory || !otherAllowed):
		return "merge"
	case squash:
		return "squash"
	case rebase:
		return "rebase"
	default:
		return "merge"
	}
}

// linearHistoryRequired reports whether branch's classic protection rule
// or an active ruleset requires linear history, which refuses a merge
// commit whatever allow_merge_commit says. Either lookup failing (no
// admin scope, no rule) reads as not required, so the merge goes ahead
// with today's precedence rather than being refused here.
func (c *Client) linearHistoryRequired(ctx context.Context, owner, name, branch string) bool {
	required, _ := c.readLinearHistory(ctx, owner, name, branch)

	return required
}

// readLinearHistory is linearHistoryRequired that also says whether a read
// failed in a way that may pass, so "not required" isn't taken as an answer.
func (c *Client) readLinearHistory(ctx context.Context, owner, name, branch string) (required, failed bool) {
	if branch == "" {
		return false, false
	}
	path := fmt.Sprintf("/repos/%s/%s/branches/%s/protection", owner, name, branch)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	prot, resp, err := c.restClient.Repositories.GetBranchProtection(ctx, owner, name, branch)
	switch {
	case err == nil:
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
		if prot.RequireLinearHistory != nil && prot.RequireLinearHistory.Enabled {
			return true, false
		}
	case errors.Is(err, ghsdk.ErrBranchNotProtected):
	default:
		failed = !definitive(err)
		warnUnreadable(ctx, path, resp, err)
		slog.Debug("github branch protection unreadable, linear history assumed off", "repo", owner+"/"+name, "branch", branch, "error", err)
	}

	rules, err := c.branchRules(ctx, owner, name, branch)
	if err != nil {
		slog.Debug("github rulesets unreadable, linear history assumed off", "repo", owner+"/"+name, "branch", branch, "error", err)

		return false, failed || !definitive(err)
	}

	return len(rules.RequiredLinearHistory) > 0, failed
}

// autoMergeLookupQuery fetches what EnableAutoMerge needs in one
// round trip: the same three allow_*_merge flags mergeMethodFor picks a
// REST merge method from, plus the pull request's own GraphQL node ID —
// enablePullRequestAutoMerge takes that ID, not owner/name/number the
// way every REST endpoint this client otherwise calls does.
const autoMergeLookupQuery = `
query($owner: String!, $name: String!, $number: Int!) {
  rateLimit { cost }
  repository(owner: $owner, name: $name) {
    mergeCommitAllowed
    squashMergeAllowed
    rebaseMergeAllowed
    defaultBranchRef {
      name
    }
    pullRequest(number: $number) {
      id
      title
      body
      baseRefName
    }
  }
}
`

// enablePullRequestAutoMergeMutation arms auto-merge on a pull request
// already looked up via autoMergeLookupQuery. GitHub's mutation returns
// nothing this client needs back, unlike the query above.
const enablePullRequestAutoMergeMutation = `
mutation($id: ID!, $method: PullRequestMergeMethod!, $headline: String, $body: String) {
  enablePullRequestAutoMerge(input: {pullRequestId: $id, mergeMethod: $method, commitHeadline: $headline, commitBody: $body}) {
    clientMutationId
  }
}
`

type autoMergeLookupResponse struct {
	Repository struct {
		MergeCommitAllowed bool `json:"mergeCommitAllowed"`
		SquashMergeAllowed bool `json:"squashMergeAllowed"`
		RebaseMergeAllowed bool `json:"rebaseMergeAllowed"`
		DefaultBranchRef   struct {
			Name string `json:"name"`
		} `json:"defaultBranchRef"`
		PullRequest struct {
			ID          string `json:"id"`
			Title       string `json:"title"`
			Body        string `json:"body"`
			BaseRefName string `json:"baseRefName"`
		} `json:"pullRequest"`
	} `json:"repository"`
}

// autoMergeMethodFor picks a merge method the repo actually allows, from
// autoMergeLookupResponse's own three flags — same merge > squash > rebase
// precedence as mergeMethodFor, just GitHub's GraphQL
// PullRequestMergeMethod enum spelling ("MERGE"/"SQUASH"/"REBASE") rather
// than the REST API's lowercase strings.
func autoMergeMethodFor(lookup autoMergeLookupResponse, linearHistory bool) string {
	r := lookup.Repository

	return strings.ToUpper(pickMergeMethod(r.MergeCommitAllowed, r.SquashMergeAllowed, r.RebaseMergeAllowed, linearHistory))
}

// EnableAutoMerge implements dashboard.PullRequestAutoMerger: arms
// owner/name#number's own native auto-merge via GitHub's
// enablePullRequestAutoMerge GraphQL mutation — REST has no equivalent
// endpoint, unlike a plain merge. That mutation asks for an explicit
// merge method rather than picking the repo's default itself, so this
// looks the pull request's node ID and the repo's allowed methods up in
// one query first, the GraphQL counterpart to MergePullRequest's own
// REST repo lookup.
func (c *Client) EnableAutoMerge(ctx context.Context, owner, name string, number int) error {
	var lookup autoMergeLookupResponse
	if err := c.graphqlDo(ctx, autoMergeLookupQuery, map[string]any{"owner": owner, "name": name, "number": number}, &lookup); err != nil {
		return asClientError(err)
	}

	vars := map[string]any{
		"id":     lookup.Repository.PullRequest.ID,
		"method": autoMergeMethodFor(lookup, c.linearHistoryRequired(ctx, owner, name, cmp.Or(lookup.Repository.PullRequest.BaseRefName, lookup.Repository.DefaultBranchRef.Name))),
	}
	// The pull request's own title for a squash, as in MergePullRequest.
	if vars["method"] == "SQUASH" {
		vars["headline"] = fmt.Sprintf("%s (#%d)", lookup.Repository.PullRequest.Title, number)
		// With the description as the body, as in MergePullRequest.
		vars["body"] = strings.TrimSpace(lookup.Repository.PullRequest.Body)
	}
	if err := c.graphqlMutate(ctx, enablePullRequestAutoMergeMutation, vars); err != nil {
		return asClientError(err)
	}

	return nil
}

// pullRequestIDQuery fetches just a pull request's GraphQL node ID, which
// disablePullRequestAutoMerge takes in place of owner/name/number.
const pullRequestIDQuery = `
query($owner: String!, $name: String!, $number: Int!) {
  rateLimit { cost }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id
    }
  }
}
`

// disablePullRequestAutoMergeMutation takes auto-merge back off a pull
// request, the counterpart of enablePullRequestAutoMergeMutation.
const disablePullRequestAutoMergeMutation = `
mutation($id: ID!) {
  disablePullRequestAutoMerge(input: {pullRequestId: $id}) {
    clientMutationId
  }
}
`

type pullRequestIDResponse struct {
	Repository struct {
		PullRequest struct {
			ID string `json:"id"`
		} `json:"pullRequest"`
	} `json:"repository"`
}

// DisableAutoMerge implements dashboard.PullRequestAutoMergeDisabler: turns
// off owner/name#number's native auto-merge via GitHub's
// disablePullRequestAutoMerge GraphQL mutation (#1293). Like EnableAutoMerge
// it looks the node ID up first, since REST has no equivalent.
func (c *Client) DisableAutoMerge(ctx context.Context, owner, name string, number int) error {
	var lookup pullRequestIDResponse
	if err := c.graphqlDo(ctx, pullRequestIDQuery, map[string]any{"owner": owner, "name": name, "number": number}, &lookup); err != nil {
		return asClientError(err)
	}
	if err := c.graphqlMutate(ctx, disablePullRequestAutoMergeMutation, map[string]any{"id": lookup.Repository.PullRequest.ID}); err != nil {
		return asClientError(err)
	}

	return nil
}

// UpdateBranch implements dashboard.BranchUpdater: merges owner/name#number's
// base branch into its head branch. When GitHub answers with its own 5xx it
// asks once more after a short wait, since the call is idempotent; the retry
// reads GitHub's "no new commits" as success, because the first try may have
// worked with only its answer lost.
func (c *Client) UpdateBranch(ctx context.Context, owner, name string, number int) (bool, error) {
	accepted, err := c.updateBranchOnce(ctx, owner, name, number)
	if !failedOnGitHubsSide(err) {
		return accepted, err
	}

	// GitHub answered with its own 5xx. Updating a branch is idempotent, so
	// one more try after a short wait is safe, and a one-off failure is the
	// usual cause. The wait ends with the request.
	select {
	case <-ctx.Done():
		return accepted, err
	case <-c.waitFor(c.serverErrorRetryWait()):
	}

	accepted, err = c.updateBranchOnce(ctx, owner, name, number)
	if upToDateAlready(err) {
		// The first try may have worked and only its answer been lost. GitHub
		// then says there is nothing new on the base: the branch is up to
		// date, which is what was asked for, so it is not a conflict.
		return false, nil
	}

	return accepted, err
}

// upToDateAlready reports whether err is GitHub's 422 for an update-branch
// request on a branch that has nothing to bring in.
func upToDateAlready(err error) bool {
	clientErr, ok := errors.AsType[*dashboard.ClientError](err)

	return ok && clientErr.Kind == dashboard.ForgeErrorConflict &&
		strings.Contains(strings.ToLower(clientErr.Error()), "no new commits")
}

func failedOnGitHubsSide(err error) bool {
	clientErr, ok := errors.AsType[*dashboard.ClientError](err)

	return ok && clientErr.ForgeFailed()
}

// defaultServerErrorRetryWait is how long a repeatable call waits before its
// one retry after GitHub's own 5xx.
const defaultServerErrorRetryWait = 2 * time.Second

// SetServerErrorRetryWait changes how long a safe, repeatable call waits
// before its one retry after GitHub answered with a 5xx. The default is two
// seconds.
func (c *Client) SetServerErrorRetryWait(d time.Duration) {
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()
	c.retryWait = d
}

func (c *Client) serverErrorRetryWait() time.Duration {
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()
	if c.retryWait > 0 {
		return c.retryWait
	}

	return defaultServerErrorRetryWait
}

// updateBranchOnce makes the one request. GitHub can schedule the update as a
// background job and answer 202 before it's actually done — go-github
// surfaces that as a *github.AcceptedError rather than a real failure
// (see its own doc comment), so that specific case is unwrapped into
// accepted=true instead of being treated as an error.
func (c *Client) updateBranchOnce(ctx context.Context, owner, name string, number int) (bool, error) {
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d/update-branch", owner, name, number)
	slog.Debug("github request", "method", http.MethodPut, "url", path)
	_, resp, err := c.restClient.PullRequests.UpdateBranch(ctx, owner, name, number, nil)
	if err != nil {
		if _, ok := errors.AsType[*ghsdk.AcceptedError](err); ok {
			c.recordRESTSuccess(ctx, http.MethodPut, path, resp)

			return true, nil
		}

		// The update-branch endpoint answers 422 when the head can't be
		// updated cleanly. That's a conflict here, but 422 stays unclassified
		// in forgeErrorKindFromStatus, where it can mean any validation
		// failure on other endpoints.
		restErr := c.restError(ctx, http.MethodPut, path, resp, err)
		if apiErr, ok := errors.AsType[*apiError](restErr); ok && apiErr.kind == dashboard.ForgeErrorUnknown {
			if errResp, ok := errors.AsType[*ghsdk.ErrorResponse](err); ok && errResp.Response != nil && errResp.Response.StatusCode == http.StatusUnprocessableEntity {
				apiErr.kind = dashboard.ForgeErrorConflict
			}
		}

		return false, asClientError(restErr)
	}
	c.recordRESTSuccess(ctx, http.MethodPut, path, resp)

	return false, nil
}

// CommentPullRequest implements dashboard.PullRequestCommenter: posts body
// as a plain comment on owner/name#number. GitHub has no separate
// pull-request-comment endpoint for a top-level comment — it's the same
// Issues API a regular issue comment uses, since every pull request is
// also an issue.
func (c *Client) CommentPullRequest(ctx context.Context, owner, name string, number int, body string) error {
	return c.postComment(ctx, owner, name, number, body)
}

// postComment posts body as a comment on issue or pull request number: both
// share GitHub's one comments endpoint. Beside an App, commentClient decides
// whether the comment goes out as a person.
func (c *Client) postComment(ctx context.Context, owner, name string, number int, body string) error {
	path := fmt.Sprintf("/repos/%s/%s/issues/%d/comments", owner, name, number)
	slog.Debug("github request", "method", http.MethodPost, "url", path)
	rest, asUser := c.commentClient(body)
	_, resp, err := rest.Issues.CreateComment(ctx, owner, name, number, &ghsdk.IssueComment{Body: &body})
	if err != nil {
		return asClientError(c.restError(ctx, http.MethodPost, path, resp, err))
	}
	if asUser {
		// A user's token has its own budget; recording it as the App's
		// would make forge-health report the wrong number.
		c.recordRequest(ctx, http.MethodPost, path, resp.StatusCode, requestlog.OutcomeSuccess, nil)
	} else {
		c.recordRESTSuccess(ctx, http.MethodPost, path, resp)
	}

	return nil
}

// AddLabel implements dashboard.PullRequestLabeler: adds label to
// owner/name#number — Renovate's own rebase/retry trigger on GitHub.
// GitHub's labels-by-name endpoint needs no ID lookup, unlike Forgejo's.
func (c *Client) AddLabel(ctx context.Context, owner, name string, number int, label string) error {
	path := fmt.Sprintf("/repos/%s/%s/issues/%d/labels", owner, name, number)
	slog.Debug("github request", "method", http.MethodPost, "url", path)
	_, resp, err := c.restClient.Issues.AddLabelsToIssue(ctx, owner, name, number, []string{label})
	if err != nil {
		return asClientError(c.restError(ctx, http.MethodPost, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodPost, path, resp)

	return nil
}

// Fetch implements dashboard.Source directly — GitHub drives its own
// fetch strategy (GraphQL vs. the REST fallback) rather than going
// through dashboard.GenericSource's one-call-per-repo model, which is
// exactly the round-trip count this exists to avoid.
func (c *Client) Fetch(ctx context.Context) dashboard.Result {
	if !c.tallying {
		return c.fetch(ctx)
	}
	ctx, tally := apistats.WithTally(ctx)
	result := c.fetch(ctx)
	spent := tally.Spent()
	result.Spent = &spent

	return result
}

func (c *Client) fetch(ctx context.Context) dashboard.Result {
	switch {
	case c.permanentError != "":
		return dashboard.Result{Health: dashboard.ForgeHealth{
			Forge: dashboard.ForgeGitHub, Reachable: false,
			Error: c.permanentError,
		}}
	case c.token != "" || c.appAuthenticated || c.userAuth:
		return c.fetchViaGraphQL(ctx)
	case c.username != "":
		return c.fetchPublicViaREST(ctx)
	default:
		return dashboard.Result{Health: dashboard.ForgeHealth{
			Forge: dashboard.ForgeGitHub, Reachable: false,
			Error: "github: neither a token nor a username is configured",
		}}
	}
}

// ---- shared error handling ----

// rateLimitFromHeaders reads the budget GitHub reports on every response,
// success or failure alike — most usefully on a failure, since that's
// the one time a person reading forge-health actually needs to see it.
// Returns nil where the headers aren't present at all (a non-rate-limit
// failure, or a host that doesn't send them).
func rateLimitFromHeaders(h http.Header) *dashboard.RateLimit {
	limit, err1 := strconv.Atoi(h.Get("X-RateLimit-Limit"))
	remaining, err2 := strconv.Atoi(h.Get("X-RateLimit-Remaining"))
	reset, err3 := strconv.ParseInt(h.Get("X-RateLimit-Reset"), 10, 64)
	if err1 != nil || err2 != nil || err3 != nil {
		return nil
	}

	return &dashboard.RateLimit{Limit: limit, Remaining: remaining, ResetsAt: time.Unix(reset, 0).UTC()}
}

// apiError wraps a failed request with the short reason apiErrorDetail
// already built, plus whatever rate-limit budget the response's headers
// carried — carried as a typed field, not folded into the message, so a
// caller can populate ForgeHealth.RateLimit even from a failed request
// without re-parsing the error string.
type apiError struct {
	msg       string
	rateLimit *dashboard.RateLimit
	kind      dashboard.ForgeErrorKind
	// status is the forge's own 5xx, and zero for anything else; requestID is
	// GitHub's X-GitHub-Request-Id for the failing request.
	status    int
	requestID string
	// fault is how a request that got no response came to none, read from the
	// transport error before msg flattened it (#4977).
	fault dashboard.Fault
	// unreadable marks a success reply that could not be read.
	unreadable bool
	// tooHeavy marks a query GitHub refused for what it would cost to run, so
	// a smaller one may pass where this one never will.
	tooHeavy bool
	// askedToWait marks a 5xx that carried Retry-After.
	askedToWait bool
	// tokenNotRenewed is ClientError's.
	tokenNotRenewed bool
}

func (e *apiError) Error() string { return e.msg }

// asClientError promotes an *apiError to *dashboard.ClientError, the same
// boundary-crossing wrap internal/forgejo's client always applies
// (forgejoError) — apiError's own Kind is otherwise invisible to a caller
// outside this package, since dashboard.WebhookManager and the API
// handler that calls through it only know how to classify the exported
// type. err that isn't an *apiError (the url.Parse failure in
// EnsureWebhook, say) passes through unchanged.
func asClientError(err error) error {
	if err == nil {
		return nil
	}
	if apiErr, ok := errors.AsType[*apiError](err); ok {
		return &dashboard.ClientError{Kind: apiErr.kind, Err: err, RateLimit: apiErr.rateLimit, UpstreamStatus: apiErr.status, RequestID: apiErr.requestID, Fault: apiErr.fault, UnreadableReply: apiErr.unreadable, TokenNotRenewed: apiErr.tokenNotRenewed}
	}

	return err
}

// rateLimitShortMessage reports a short reason instead of GitHub's own
// message whenever the response says rate limiting is the actual cause.
// The real body ("API rate limit exceeded for user ID 511318. If you
// reach out to GitHub Support for help, please include the request ID
// ... For more on scraping GitHub and how it may affect your rights,
// please review our Terms of Service...") is legal boilerplate with an
// account ID in it. The short reason is what the apiError and the logs
// carry and what classifies the failure as rate limited; the client sees
// only the mapped wording (mapHealthError), and the budget itself comes from
// the RateLimit rateLimitFromHeaders reports alongside this. Checked from
// headers first, because GitHub reports rate limiting more than one way: a
// non-2xx status with this body shape, and, seen live, an HTTP 200
// carrying the same complaint as a GraphQL-level error instead.
// bodyMessage is the fallback for a third shape, also confirmed live
// (#360): a secondary/abuse-limit rejection with none of the expected
// X-RateLimit-* headers at all. ok is false for anything else (a bad
// token, a real outage), which keeps GitHub's own message in the apiError.
func rateLimitShortMessage(h http.Header, bodyMessage string) (msg string, ok bool) {
	if h.Get("X-RateLimit-Remaining") == "0" {
		return "rate limit exceeded", true
	}
	if retryAfter := h.Get("Retry-After"); retryAfter != "" {
		return fmt.Sprintf("rate limited, retry after %ss", retryAfter), true
	}
	if strings.Contains(strings.ToLower(bodyMessage), "rate limit") {
		return "rate limit exceeded", true
	}

	return "", false
}

// forgeErrorKindFromStatus classifies an HTTP status code from a response
// GitHub actually sent back. Rate limiting is classified from headers
// first (rateLimitShortMessage) wherever that's checked before this, since
// GitHub doesn't always use 429 for it (403 with a zero remaining budget
// is the more common shape) — this is the fallback for the rest.
func forgeErrorKindFromStatus(statusCode int) dashboard.ForgeErrorKind {
	switch statusCode {
	case http.StatusUnauthorized, http.StatusForbidden:
		return dashboard.ForgeErrorUnauthorized
	case http.StatusNotFound:
		return dashboard.ForgeErrorNotFound
	case http.StatusTooManyRequests:
		return dashboard.ForgeErrorRateLimited
	// MethodNotAllowed is what GitHub's own merge endpoint returns for a
	// PR that isn't currently mergeable; Conflict covers the sha-mismatch
	// case the same endpoint also uses.
	case http.StatusMethodNotAllowed, http.StatusConflict:
		return dashboard.ForgeErrorConflict
	// GitHub's edge answering for a backend that did not: it responded, so
	// this is not unreachable (#3527).
	case http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return dashboard.ForgeErrorUpstream
	default:
		return dashboard.ForgeErrorUnknown
	}
}

// graphqlErrorKind classifies a GraphQL query-level error (an HTTP 200
// with a populated "errors" array, so there's no status code to key off)
// by the extension type GitHub's own GraphQL errors carry. Not formally
// versioned API, so an unrecognized or absent type falls back to unknown
// rather than guessing.
func graphqlErrorKind(extensionType string) dashboard.ForgeErrorKind {
	switch extensionType {
	case "FORBIDDEN", "UNAUTHENTICATED", "INSUFFICIENT_SCOPES":
		return dashboard.ForgeErrorUnauthorized
	case "NOT_FOUND":
		return dashboard.ForgeErrorNotFound
	case "RATE_LIMITED":
		return dashboard.ForgeErrorRateLimited
	default:
		return dashboard.ForgeErrorUnknown
	}
}

// rateLimitHeaders is the part of a refused response's headers that can say it
// was rate limited. Retry-After is also valid on a server error (RFC 9110
// 10.2.3), where it says nothing about this account's budget (#6352).
func rateLimitHeaders(resp *http.Response) http.Header {
	if resp.StatusCode < http.StatusInternalServerError {
		return resp.Header
	}
	h := resp.Header.Clone()
	h.Del("Retry-After")

	return h
}

// apiErrorDetail turns a failed response into the reason a person reading
// the dashboard's forge-health error actually needs — and the rate-limit
// budget the response reported, if any.
func apiErrorDetail(resp *http.Response) (string, *dashboard.RateLimit) {
	rl := rateLimitFromHeaders(resp.Header)

	if msg, ok := rateLimitShortMessage(rateLimitHeaders(resp), ""); ok {
		return msg, rl
	}

	msg := resp.Status
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
	if err == nil {
		var apiErr struct {
			Message string `json:"message"`
		}
		if json.Unmarshal(body, &apiErr) == nil && apiErr.Message != "" {
			msg = apiErr.Message
		}
	}
	// The header check above already caught the two shapes GitHub sends
	// with rate-limit headers attached; this catches the third, header-
	// less shape now that the body's actually been read (#360).
	if short, ok := rateLimitShortMessage(nil, msg); ok {
		return short, rl
	}

	return msg, rl
}

// ==== GraphQL path (token) ====

type graphqlLabelNode struct {
	Name  string `json:"name"`
	Color string `json:"color"`
}

func labelsFromNodes(nodes []graphqlLabelNode) []dashboard.Label {
	out := make([]dashboard.Label, 0, len(nodes))
	for _, n := range nodes {
		out = append(out, dashboard.Label{Name: n.Name, Color: n.Color})
	}

	return out
}

type graphqlActor struct {
	Login     string `json:"login"`
	AvatarURL string `json:"avatarUrl"`
}

// authorAvatarURL is the author's avatar, empty for a deleted account.
func authorAvatarURL(a *graphqlActor) string {
	if a == nil {
		return ""
	}

	return a.AvatarURL
}

// authorLogin reports "ghost" for a null author — GitHub's own name for a
// deleted account, the same label the REST API's web UI uses.
func authorLogin(a *graphqlActor) string {
	if a == nil {
		return "ghost"
	}

	return a.Login
}

type stateCount struct {
	State string `json:"state"`
	Count int    `json:"count"`
}

type statusCheckRollup struct {
	State    string `json:"state"`
	Contexts *struct {
		CheckRunCountsByState      []stateCount `json:"checkRunCountsByState"`
		StatusContextCountsByState []stateCount `json:"statusContextCountsByState"`
		// Nodes are the checks themselves. Only the default-branch read
		// (#1224) asks for them; a pull request's rollup leaves them out.
		Nodes []branchContext `json:"nodes"`
	} `json:"contexts"`
	// jobsCut is set by keepNewestRuns when the commit has more checks than it
	// could read, so the counts rebuilt from the nodes don't hide it. Not part
	// of the response.
	jobsCut bool
	// statusesCounted is set by keepNewestRuns when GitHub counted a commit
	// status, so rebuilding the counts from the listed checks can't hide it.
	// Not part of the response.
	statusesCounted bool
	// duplicates is how many statuses of each state repeat a check run of the
	// head (#5167), read by settleHeadChecks. A pull request's row leaves
	// them out of its counts; a default branch lists them and keeps them. Not
	// part of the response.
	duplicates map[string]int
}

// settleFailedRollup applies #722's rule to a FAILURE/ERROR rollup. GitHub
// counts a cancelled run (superseded by a newer push or a concurrency
// group) as a failure until the new run replaces it, so a re-running
// pull request reads as failing while its real pipeline is still queued.
// With no genuinely failed context and at least one still waiting or
// running, the rollup is stale: pending. A real failure stays a failure
// even while others run, and cancelled-only with nothing running stays a
// failure because nothing is coming to replace it. Without counts (an
// older response shape) the rollup state stands.
func (r *statusCheckRollup) settleFailedRollup() dashboard.CIStatus {
	if r.Contexts == nil {
		return dashboard.CIFailure
	}
	failed := r.hasFailedContext(failureKinds{heldRun: true})
	var running bool
	for _, c := range r.Contexts.CheckRunCountsByState {
		if c.Count > 0 && slices.Contains(runningCheckRunStates, c.State) {
			running = true
		}
	}
	for _, c := range r.Contexts.StatusContextCountsByState {
		if c.Count > 0 && (c.State == "PENDING" || c.State == "EXPECTED") {
			running = true
		}
	}
	if running && !failed {
		return dashboard.CIPending
	}

	return dashboard.CIFailure
}

var runningCheckRunStates = []string{"QUEUED", "IN_PROGRESS", "PENDING", "WAITING", "REQUESTED"}

// failureKinds picks which of the less clear-cut check run states hasFailedContext
// counts as a failure. A job that failed, timed out, failed to start or went
// stale, and a failed or errored status, always count.
type failureKinds struct {
	// heldRun counts a run held as action_required: the rollup rule (#722)
	// reads it as a failure, while the held-for-approval rule does not (#1933).
	heldRun bool
	// cancelled counts a cancelled run: the held-for-approval rule keeps a
	// cancelled run beside a held one a failure, the rollup rule has its own
	// handling for it (#1950).
	cancelled bool
}

// hasFailedContext reports a check run or status context that really failed.
// The one list both settleFailedRollup and failsOnlyForApproval read, so the
// two can't drift; kinds names the one place they differ on purpose.
func (r *statusCheckRollup) hasFailedContext(kinds failureKinds) bool {
	for _, c := range r.Contexts.CheckRunCountsByState {
		if c.Count > 0 && kinds.failedRun(c.State) {
			return true
		}
	}
	for _, c := range r.Contexts.StatusContextCountsByState {
		if c.Count > 0 && (c.State == "FAILURE" || c.State == "ERROR") {
			return true
		}
	}

	return false
}

// failedRun reports a check run state that counts as a failed job.
func (k failureKinds) failedRun(state string) bool {
	switch state {
	case "FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "STALE":
		return true
	case "ACTION_REQUIRED":
		return k.heldRun
	case "CANCELLED":
		return k.cancelled
	default:
		return false
	}
}

type prCommitNode struct {
	Commit struct {
		// ID is what the commit's checks are looked up by (#5116).
		ID string `json:"id"`
		// Oid says which commit the rollup is of (#1311).
		Oid               string             `json:"oid"`
		StatusCheckRollup *statusCheckRollup `json:"statusCheckRollup"`
	} `json:"commit"`
}

// ciFromRollup maps GraphQL's own combined-status field — computed
// server-side across both Actions check-runs and any legacy commit
// status, the same fallback ciStatus used to do by hand against two REST
// endpoints. Whether the rollup belongs to the pull request's head is decided
// by mapPullRequest (rollupIsOfAnotherCommit), not here.
func ciFromRollup(commits []prCommitNode) dashboard.CIStatus {
	if len(commits) == 0 {
		return dashboard.CINone
	}

	return commits[0].Commit.StatusCheckRollup.pullRequestCI()
}

// checkCountsOf tallies the rollup's per-state counts the query already asks
// for into the four a client draws, so a pull request says how far its
// pipeline is without another request. No rollup, no checks.
func checkCountsOf(commits []prCommitNode) dashboard.CheckCounts {
	if len(commits) == 0 {
		return dashboard.CheckCounts{}
	}

	return commits[0].Commit.StatusCheckRollup.checkCounts()
}

// checkCounts sorts every check run and status context into one count, so the
// counts add up to the checks the pipeline lists and agree with the overall
// state (ci): a pending pull request never carries a failed count.
//
// A cancelled run and a run held as ACTION_REQUIRED have counts of their own
// beside the others. Neither is a failure, for the reason ci() gives them their
// own handling: a held run is awaiting approval, which has its own flag and its
// own pill (#1280, #1933), and a cancelled one was superseded by a push or a
// concurrency group (#722, #1950). Counted as failed they would put a red count
// under Running. Counted nowhere, the segments add up to fewer checks than the
// dialog lists (#4064).
//
// COMPLETED counts as passed: GitHub reports a finished run under its
// conclusion (SUCCESS, FAILURE, ...), so a bare COMPLETED carries no failure of
// its own, and a failing one is a state of its own that is counted as failed.
func (r *statusCheckRollup) checkCounts() dashboard.CheckCounts {
	var duplicates map[string]int
	if r != nil {
		duplicates = r.duplicates
	}
	out := r.tally(duplicates)
	out.Cancelled = r.runsInState("CANCELLED")
	out.Held = r.runsInState("ACTION_REQUIRED")

	return out
}

// rawCheckCounts is the tally with cancelled and held runs left out, which
// checkCounts adds, and every state it cannot grade in unknown. It counts every
// status the rollup counts: a default branch lists them all.
func (r *statusCheckRollup) rawCheckCounts() dashboard.CheckCounts { return r.tally(nil) }

// tally is rawCheckCounts less the statuses in duplicates, by state.
func (r *statusCheckRollup) tally(duplicates map[string]int) dashboard.CheckCounts {
	var out dashboard.CheckCounts
	if r == nil || r.Contexts == nil {
		return out
	}
	for _, c := range r.Contexts.CheckRunCountsByState {
		switch c.State {
		case "SUCCESS", "NEUTRAL", "COMPLETED":
			out.Passed += c.Count
		case "SKIPPED":
			out.Passed += c.Count
			out.Skipped += c.Count
		case "IN_PROGRESS":
			out.Running += c.Count
		case "QUEUED", "PENDING", "WAITING", "REQUESTED":
			out.Waiting += c.Count
			out.Queued += c.Count
		case "FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "STALE":
			out.Failed += c.Count
		case "CANCELLED", "ACTION_REQUIRED":
			// Counted apart by checkCounts.
		default:
			// A state GitHub added later is counted on its own, not hidden
			// in a count that means something.
			out.Unknown += c.Count
		}
	}
	for _, c := range r.Contexts.StatusContextCountsByState {
		c.Count = max(c.Count-duplicates[c.State], 0)
		switch c.State {
		case "SUCCESS":
			out.Passed += c.Count
		case "PENDING", "EXPECTED":
			out.Waiting += c.Count
		case "FAILURE", "ERROR":
			out.Failed += c.Count
		default:
			out.Unknown += c.Count
		}
	}

	return out
}

func failingOnlyForApprovalOf(commits []prCommitNode) bool {
	if len(commits) == 0 {
		return false
	}

	return commits[0].Commit.StatusCheckRollup.failsOnlyForApproval()
}

func awaitingApprovalOf(commits []prCommitNode) bool {
	if len(commits) == 0 {
		return false
	}

	return commits[0].Commit.StatusCheckRollup.awaitingApproval()
}

// runAwaitingApprovalOf is the row's waiting, not_waiting or unknown. Only a rollup read for
// the head commit answers: no commit came back, the commit's id is missing
// while the head's is known, or the rollup is of another commit, and the
// answer is unknown, never no.
func runAwaitingApprovalOf(commits []prCommitNode, headOid string, awaiting bool) dashboard.ApprovalWait {
	switch {
	case len(commits) == 0,
		commits[0].Commit.Oid == "" && headOid != "",
		rollupIsOfAnotherCommit(commits, headOid):
		return dashboard.ApprovalWaitUnknown
	case awaiting:
		return dashboard.ApprovalWaitWaiting
	default:
		return dashboard.ApprovalWaitNotWaiting
	}
}

// rollupIsOfAnotherCommit reports whether the last commit, whose rollup is read,
// is known not to be the head. GitHub updates a pull request's commit list in a
// background job after a push, so one response can carry the new head, and a
// merge state worked out against it, beside the previous commit's finished
// rollup. A rollup of a commit that isn't the head says nothing about the head,
// so mapPullRequest reads it as pending until the lists agree (#1311). Without
// both ids there is nothing to compare, and the rollup stands.
//
// It takes commits(last: 1) as the head commit, so a pull request whose commits
// came back in another order would read pending until a push. The debug line in
// mapPullRequest shows when that happens.
func rollupIsOfAnotherCommit(commits []prCommitNode, headOid string) bool {
	if len(commits) == 0 {
		return false
	}
	oid := commits[0].Commit.Oid

	return oid != "" && headOid != "" && oid != headOid
}

// runsInState is how many check runs the rollup counts in one state.
func (r *statusCheckRollup) runsInState(state string) int {
	if r == nil || r.Contexts == nil {
		return 0
	}
	for _, c := range r.Contexts.CheckRunCountsByState {
		if c.State == state {
			return c.Count
		}
	}

	return 0
}

// awaitingApproval reports whether any run is held as ACTION_REQUIRED, which is
// how GitHub shows a workflow waiting for someone to approve it (#1280). A
// third-party check app can also conclude action_required, which this can't tell
// apart until the spike in #1280 (criterion 5) says how.
func (r *statusCheckRollup) awaitingApproval() bool {
	if r == nil || r.Contexts == nil {
		return false
	}
	for _, c := range r.Contexts.CheckRunCountsByState {
		if c.State == "ACTION_REQUIRED" && c.Count > 0 {
			return true
		}
	}

	return false
}

// failsOnlyForApproval reports whether held runs are the only reason the
// rollup reads as failing: at least one run is held, and no job or status really
// failed (#1933). A held run beside a failed job is still a failure.
func (r *statusCheckRollup) failsOnlyForApproval() bool {
	if !r.awaitingApproval() {
		return false
	}

	return !r.hasFailedContext(failureKinds{cancelled: true})
}

// pullRequestCI is ci() for a pull request row. GitHub rolls a cancelled run up
// as FAILURE and keeps it there until a run replaces it; with no failed check,
// no failed or errored status, no held run and nothing running, nothing broke,
// so the row says Cancelled (#3301, which reverses #722's third criterion). A
// default branch keeps ci() and reads its cancelled runs itself (#1950).
func (r *statusCheckRollup) pullRequestCI() dashboard.CIStatus {
	ci := r.ci()
	if ci == dashboard.CIFailure && r != nil && r.Contexts != nil &&
		!r.hasFailedContext(failureKinds{heldRun: true}) && r.runsInState("CANCELLED") > 0 {
		return dashboard.CICancelled
	}

	return ci
}

// ci is the rollup's combined result. A commit with no rollup (nil) has no
// checks at all.
func (r *statusCheckRollup) ci() dashboard.CIStatus {
	if r == nil {
		return dashboard.CINone
	}
	switch r.State {
	case "SUCCESS":
		return dashboard.CISuccess
	case "ERROR", "FAILURE":
		return r.settleFailedRollup()
	case "PENDING", "EXPECTED":
		return dashboard.CIPending
	default:
		return dashboard.CINone
	}
}

// mergeStatusFromGraphQL maps GitHub's own mergeStateStatus — CLEAN is the
// only genuinely mergeable state; DIRTY is a real conflict; BLOCKED
// and HAS_HOOKS both mean something else is stopping the merge without
// asserting a conflict, and neither has any other dedicated UI signal, so
// they stay MergeBlocked (#359's acceptance
// criteria: narrow what triggers the pill, don't remove it). UNSTABLE
// is its own status (#955, #956): GitHub still lets the merge through, a
// non-required check is only failing or running. BEHIND is
// deliberately its own case, not folded in with them: Behind (set
// alongside this from the same mergeStateStatus, see FetchRepo) already
// carries that exact fact and drives the Update-branch button, a more
// specific and actionable signal than a generic "Blocked" pill saying the
// same thing again — see dashboard.PullRequest.Behind's own doc comment.
// DRAFT and UNKNOWN (GitHub hasn't finished computing it yet) both fall
// back to MergeUnknown rather than guessing. See design.md's Decisions in
// openspec/changes/archive/*/show-pr-merge-status for the mapping.
func mergeStatusFromGraphQL(state string) dashboard.MergeStatus {
	switch state {
	case "CLEAN":
		return dashboard.MergeMergeable
	case "DIRTY":
		return dashboard.MergeConflicting
	case "UNSTABLE":
		return dashboard.MergeUnstable
	case "BLOCKED", "HAS_HOOKS":
		return dashboard.MergeBlocked
	default:
		return dashboard.MergeUnknown
	}
}

type graphqlAutoMergeRequest struct {
	MergeMethod string `json:"mergeMethod"`
	// EnabledBy is who armed it; nil when GitHub doesn't say (a deleted account).
	EnabledBy *graphqlEnabledBy `json:"enabledBy"`
}

type graphqlEnabledBy struct {
	Typename string `json:"__typename"`
	Login    string `json:"login"`
}

type graphqlPullRequest struct {
	Milestone *dashboard.PullRequestMilestone `json:"milestone"`
	// State is only asked for by the batched pending-check query, which looks
	// pull requests up by number and so may find one that has since closed.
	State            string        `json:"state"`
	Number           int           `json:"number"`
	Title            string        `json:"title"`
	URL              string        `json:"url"`
	IsDraft          bool          `json:"isDraft"`
	Author           *graphqlActor `json:"author"`
	MergeStateStatus string        `json:"mergeStateStatus"`
	// HeadRefOid feeds resolveAmbiguousBehind's own compare(headRef:)
	// call — see its doc comment and #495 for why mergeStateStatus alone
	// isn't a reliable behind/not-behind signal.
	HeadRefOid  string `json:"headRefOid"`
	BaseRefName string `json:"baseRefName"`
	// BaseRef is the base branch as it is now, nil once it is deleted.
	// baseRefOid is not asked: it is not documented to be the branch's tip.
	BaseRef     *graphqlRef `json:"baseRef"`
	HeadRefName string      `json:"headRefName"`
	// Body feeds Renovate's rebase box (#1349) and, for every pull request, the
	// tickets it mentions (MentionsIssues) and references (RefsIssues). It is never sent on as it is.
	Body              string                   `json:"body"`
	IsCrossRepository bool                     `json:"isCrossRepository"`
	HeadRef           *graphqlHeadRef          `json:"headRef"`
	AutoMergeRequest  *graphqlAutoMergeRequest `json:"autoMergeRequest"`
	// ViewerCanEnableAutoMerge is GitHub's own per-viewer answer to
	// whether enablePullRequestAutoMerge would be accepted (#738). A
	// pointer so a response without the field maps to unknown, not false.
	ViewerCanEnableAutoMerge *bool `json:"viewerCanEnableAutoMerge"`
	// The three review fields ride on the existing query, so review state
	// costs no per-PR calls (#683). ReviewDecision is null when no review
	// is required by branch protection; the two pointers being nil means
	// the response carried no review data at all.
	ReviewDecision *string `json:"reviewDecision"`
	ReviewRequests *struct {
		TotalCount int `json:"totalCount"`
		Nodes      []struct {
			// RequestedReviewer is a union: a User has a login, a Team or a
			// Mannequin comes back without one.
			RequestedReviewer struct {
				Login string `json:"login"`
			} `json:"requestedReviewer"`
		} `json:"nodes"`
	} `json:"reviewRequests"`
	LatestReviews *struct {
		Nodes []struct {
			State string `json:"state"`
		} `json:"nodes"`
	} `json:"latestReviews"`
	// ClosingIssuesReferences is GitHub's own list of the issues the pull
	// request closes on merge. Only the first 10 are read.
	ClosingIssuesReferences *struct {
		Nodes []struct {
			Number     int    `json:"number"`
			URL        string `json:"url"`
			State      string `json:"state"`
			Repository struct {
				NameWithOwner string `json:"nameWithOwner"`
			} `json:"repository"`
		} `json:"nodes"`
	} `json:"closingIssuesReferences"`
	// Comments feeds the conversation comment count (#1953).
	Comments *struct {
		TotalCount int `json:"totalCount"`
	} `json:"comments"`
	// NewestConversation is the newest conversation comment, for
	// LastCommentAt (#4539).
	NewestConversation *struct {
		Nodes []struct {
			CreatedAt time.Time `json:"createdAt"`
		} `json:"nodes"`
	} `json:"newestConversation"`
	// ReviewThreads feeds the review comment and open thread counts (#1335).
	// Only the first 30 threads are read, so a pull request with more
	// undercounts. Fewer than that keeps the query well under GitHub's 500,000
	// node limit across 50 repositories of 50 pull requests each.
	ReviewThreads *struct {
		Nodes []struct {
			IsResolved bool `json:"isResolved"`
			Comments   struct {
				TotalCount int `json:"totalCount"`
			} `json:"comments"`
			// Newest is the thread's newest comment, for LastCommentAt.
			Newest *struct {
				Nodes []struct {
					CreatedAt time.Time `json:"createdAt"`
				} `json:"nodes"`
			} `json:"newest"`
		} `json:"nodes"`
	} `json:"reviewThreads"`
	// Additions, Deletions and ChangedFiles feed mapPullRequest's own
	// Empty computation — GraphQL always returns these as plain (never
	// null) Ints, unlike Forgejo's SDK.
	Additions    int `json:"additions"`
	Deletions    int `json:"deletions"`
	ChangedFiles int `json:"changedFiles"`
	Labels       struct {
		Nodes []graphqlLabelNode `json:"nodes"`
	} `json:"labels"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
	Commits   struct {
		Nodes []prCommitNode `json:"nodes"`
	} `json:"commits"`
	// BranchCommits is the branch's first commits with their authors, read
	// only to tell whether someone other than the pull request's bot wrote one.
	BranchCommits struct {
		TotalCount int `json:"totalCount"`
		Nodes      []struct {
			Commit struct {
				Author struct {
					Name string `json:"name"`
					User *struct {
						Login string `json:"login"`
					} `json:"user"`
				} `json:"author"`
			} `json:"commit"`
		} `json:"nodes"`
	} `json:"branchCommits"`
}

type graphqlIssue struct {
	Number int           `json:"number"`
	Title  string        `json:"title"`
	URL    string        `json:"url"`
	Author *graphqlActor `json:"author"`
	Labels struct {
		Nodes []graphqlLabelNode `json:"nodes"`
	} `json:"labels"`
	CreatedAt time.Time         `json:"createdAt"`
	UpdatedAt time.Time         `json:"updatedAt"`
	Milestone *graphqlMilestone `json:"milestone"`
	SubIssues subIssuesSummary  `json:"subIssuesSummary"`
}

// subIssuesSummary is the same two counts in GraphQL and in REST.
type subIssuesSummary struct {
	Total     int `json:"total"`
	Completed int `json:"completed"`
}

// progress is nil for an issue with no sub-issues.
func (s subIssuesSummary) progress() *dashboard.SubIssueProgress {
	if s.Total == 0 {
		return nil
	}

	return &dashboard.SubIssueProgress{Done: s.Completed, Total: s.Total}
}

// graphqlMilestone's openIssueCount and closedIssueCount include pull
// requests, as REST's do. OpenIssues and ClosedIssues are issue-only totals,
// read only where the selection asks for them: the repository's own
// milestones, since a per-issue selection can't hold a nested connection.
type graphqlMilestone struct {
	Number           int           `json:"number"`
	Title            string        `json:"title"`
	State            string        `json:"state"`
	DueOn            *time.Time    `json:"dueOn"`
	URL              string        `json:"url"`
	Description      string        `json:"description"`
	CreatedAt        *time.Time    `json:"createdAt"`
	ClosedAt         *time.Time    `json:"closedAt"`
	OpenIssueCount   int           `json:"openIssueCount"`
	ClosedIssueCount int           `json:"closedIssueCount"`
	OpenIssues       *graphqlTotal `json:"openIssues"`
	ClosedIssues     *graphqlTotal `json:"closedIssues"`
}

type graphqlTotal struct {
	TotalCount int `json:"totalCount"`
}

type graphqlRepo struct {
	graphqlMergeSettings

	Name       string `json:"name"`
	URL        string `json:"url"`
	IsArchived bool   `json:"isArchived"`
	IsFork     bool   `json:"isFork"`
	// Visibility is the forge's own word for it, in either case: GraphQL's
	// PUBLIC, PRIVATE or INTERNAL, or the lower-case form of a REST listing.
	// repoFrom normalises it.
	Visibility       string `json:"visibility"`
	ViewerPermission string `json:"viewerPermission"`
	Stars            int    `json:"stargazerCount"`
	Forks            int    `json:"forkCount"`
	// UsesCustomOpenGraphImage and OpenGraphImageURL are the repository's
	// social preview: the URL is always present, a generated card when no
	// image was uploaded, so only the flag says it is the maintainer's own.
	UsesCustomOpenGraphImage bool   `json:"usesCustomOpenGraphImage"`
	OpenGraphImageURL        string `json:"openGraphImageUrl"`
	Owner                    struct {
		Login string `json:"login"`
	} `json:"owner"`
	// LatestRelease is the newest published release, null for none.
	LatestRelease *graphqlRelease `json:"latestRelease"`
	PullRequests  struct {
		Nodes []graphqlPullRequest `json:"nodes"`
	} `json:"pullRequests"`
	// PullRequestsTotal is the repo's true open pull request count, which a
	// batched page of itemsPerRepo can fall short of (#5425).
	PullRequestsTotal struct {
		TotalCount int `json:"totalCount"`
	} `json:"pullRequestsTotal"`
	// IssuesTotal is the repo's own true current open-issue count,
	// queried unfiltered alongside Issues' own since-filtered delta
	// (#381) — what mergeIssueDelta reconciles a merge against. See
	// reposQueryTemplate's own "issuesTotal:" alias.
	IssuesTotal struct {
		TotalCount int `json:"totalCount"`
	} `json:"issuesTotal"`
	Issues struct {
		Nodes []graphqlIssue `json:"nodes"`
	} `json:"issues"`
	// Milestones are the repo's own, read beside the since-filtered issues:
	// their counts include pull requests, which move without any issue changing
	// (#6269).
	Milestones struct {
		Nodes []graphqlMilestone `json:"nodes"`
	} `json:"milestones"`
	// DefaultBranchRef is null for a repo with no commit yet (#1224).
	DefaultBranchRef *graphqlBranchRef `json:"defaultBranchRef"`
	// refused is why this repo's own query was refused, when it was.
	refused error
}

// hasWriteAccess mirrors the REST client's old permissions.push filter —
// GraphQL's viewerPermission is a coarser ADMIN/MAINTAIN/WRITE/TRIAGE/READ
// enum, and write access is anything at WRITE or above.
func hasWriteAccess(permission string) bool {
	switch permission {
	case "ADMIN", "MAINTAIN", "WRITE":
		return true
	default:
		return false
	}
}

// canManageWebhooks mirrors GitHub's own requirement for its hooks
// endpoints: admin on the repo, not merely write access — anything less
// than ADMIN gets a 404 from GET .../hooks (see Client.HasWebhook's doc
// comment), which without this check reads as a broken hook setup
// instead of a permission this app already knew about.
func canManageWebhooks(permission string) bool {
	return permission == "ADMIN"
}

type repoConnection struct {
	PageInfo struct {
		HasNextPage bool   `json:"hasNextPage"`
		EndCursor   string `json:"endCursor"`
	} `json:"pageInfo"`
	Nodes []graphqlRepo `json:"nodes"`
}

type reposQueryResponse struct {
	RateLimit *struct {
		Limit     int       `json:"limit"`
		Cost      int       `json:"cost"`
		Remaining int       `json:"remaining"`
		ResetAt   time.Time `json:"resetAt"`
	} `json:"rateLimit"`
	Viewer struct {
		Repositories repoConnection `json:"repositories"`
	} `json:"viewer"`
}

// reposQuery fetches everything one refresh needs in a single round trip
// per page: the token's own rate-limit budget, every repo it can push to
// (forks excluded server-side), and each repo's open pull requests
// (drafts, labels, and combined CI status via statusCheckRollup) and open
// issues. GraphQL cleanly separates issues from pull requests, unlike
// REST's single endpoint — no client-side "is this actually a PR"
// filtering needed.
const reposQueryTemplate = `
query($cursor: String, $since: DateTime) {
  rateLimit {
    limit
    cost
    remaining
    resetAt
  }
  viewer {
    repositories(first: 50, after: $cursor, affiliations: [OWNER, COLLABORATOR], isFork: false) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        name
        url
        isArchived
        isFork
        visibility
        stargazerCount forkCount
        viewerPermission
        mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed deleteBranchOnMerge
        usesCustomOpenGraphImage
        openGraphImageUrl
        owner {
          login
        }
        pullRequests(states: OPEN, first: %[1]d, orderBy: {field: CREATED_AT, direction: DESC}) {
          nodes {
            number
            title
            milestone {
              number
              title
            }
            url
            isDraft
            author {
              login
              avatarUrl
            }
            mergeStateStatus
            headRefOid
            baseRefName
            baseRef { target { oid } }
            headRefName
            body
            isCrossRepository
            headRef { refUpdateRule { allowsDeletions } }
            additions
            deletions
            changedFiles
            autoMergeRequest {
              mergeMethod
              enabledBy { __typename login }
            }
            viewerCanEnableAutoMerge
            reviewDecision
            reviewRequests(first: 20) {
              totalCount
              nodes {
                requestedReviewer {
                  ... on User {
                    login
                  }
                }
              }
            }
            closingIssuesReferences(first: 10) {
              nodes {
                number
                url
                state
                repository {
                  nameWithOwner
                }
              }
            }
            latestReviews(first: 10) {
              nodes {
                state
              }
            }
            comments {
              totalCount
            }
            newestConversation: comments(last: 1) {
              nodes {
                createdAt
              }
            }
            reviewThreads(first: 30) {
              nodes {
                isResolved
                comments {
                  totalCount
                }
                newest: comments(last: 1) {
                  nodes {
                    createdAt
                  }
                }
              }
            }
            labels(first: 20) {
              nodes {
                name
                color
              }
            }
            createdAt
            updatedAt
            branchCommits: commits(first: 20) {
              totalCount
              nodes { commit { author { name user { login } } } }
            }
            commits(last: 1) {
              nodes {
                commit {
                  id
                  oid
                  statusCheckRollup {
                    state
                    contexts(first: 1) {
                      checkRunCountsByState { state count }
                      statusContextCountsByState { state count }
                    }
                  }
                }
              }
            }
          }
        }
        pullRequestsTotal: pullRequests(states: OPEN) {
          totalCount
        }
        issuesTotal: issues(states: OPEN) {
          totalCount
        }
        issues(states: OPEN, first: %[1]d, filterBy: {since: $since}, orderBy: {field: CREATED_AT, direction: DESC}) {
          nodes {
            number
            title
            url
            author {
              login
              avatarUrl
            }
            labels(first: 20) {
              nodes {
                name
                color
              }
            }
            createdAt
            updatedAt
            subIssuesSummary { total completed }
            milestone {
              number
              title
              state
              dueOn
              url
              openIssueCount
              closedIssueCount
            }
          }
        }
        milestones(first: 100) {
          nodes {
            number
            title
            state
            dueOn
            url
            openIssueCount
            closedIssueCount
            openIssues: issues(states: OPEN, first: 1) { totalCount }
            closedIssues: issues(states: CLOSED, first: 1) { totalCount }
          }
        }
        %[2]s
      }
    }
  }
}
`

var reposQuery = fmt.Sprintf(reposQueryTemplate, itemsPerRepo, defaultBranchSelection)

// appRepoFieldsTemplate is the per-repo pull-request/issue selection
// fetchAppRepos embeds once per alias in its batched query — the same
// shape reposQueryTemplate's own node selection uses, minus
// isArchived/isFork/owner/viewerPermission: fetchAppRepos already has
// those from the REST installation/repositories listing that names
// each repo in the first place, and there's no viewerPermission to ask
// an installation token's "viewer" for (#625).
const appRepoFieldsTemplate = `
    mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed deleteBranchOnMerge
    usesCustomOpenGraphImage
    openGraphImageUrl
    pullRequests(states: OPEN, first: %[1]d, orderBy: {field: CREATED_AT, direction: DESC}) {
      nodes {
        number
        title
        milestone {
          number
          title
        }
        url
        isDraft
        author {
          login
          avatarUrl
        }
        mergeStateStatus
        headRefOid
        baseRefName
        baseRef { target { oid } }
        headRefName
        body
        isCrossRepository
        headRef { refUpdateRule { allowsDeletions } }
        additions
        deletions
        changedFiles
        autoMergeRequest {
          mergeMethod
          enabledBy { __typename login }
        }
        viewerCanEnableAutoMerge
        reviewDecision
        reviewRequests(first: 20) {
          totalCount
          nodes {
            requestedReviewer {
              ... on User {
                login
              }
            }
          }
        }
        closingIssuesReferences(first: 10) {
          nodes {
            number
            url
            state
            repository {
              nameWithOwner
            }
          }
        }
        latestReviews(first: 10) {
          nodes {
            state
          }
        }
        comments {
          totalCount
        }
        newestConversation: comments(last: 1) {
          nodes {
            createdAt
          }
        }
        reviewThreads(first: 30) {
          nodes {
            isResolved
            comments {
              totalCount
            }
            newest: comments(last: 1) {
              nodes {
                createdAt
              }
            }
          }
        }
        labels(first: 20) {
          nodes {
            name
            color
          }
        }
        createdAt
        updatedAt
        branchCommits: commits(first: 20) {
          totalCount
          nodes { commit { author { name user { login } } } }
        }
        commits(last: 1) {
          nodes {
            commit {
              id
              oid
              statusCheckRollup {
                state
                contexts(first: 1) {
                  checkRunCountsByState { state count }
                  statusContextCountsByState { state count }
                }
              }
            }
          }
        }
      }
    }
    pullRequestsTotal: pullRequests(states: OPEN) {
      totalCount
    }
    issuesTotal: issues(states: OPEN) {
      totalCount
    }
    issues(states: OPEN, first: %[1]d, filterBy: {since: $since}, orderBy: {field: CREATED_AT, direction: DESC}) {
      nodes {
        number
        title
        url
        author {
          login
          avatarUrl
        }
        labels(first: 20) {
          nodes {
            name
            color
          }
        }
        createdAt
        updatedAt
        subIssuesSummary { total completed }
        milestone {
          number
          title
          state
          dueOn
          url
          openIssueCount
          closedIssueCount
        }
      }
    }
    milestones(first: 100) {
      nodes {
        number
        title
        state
        dueOn
        url
        openIssueCount
        closedIssueCount
        openIssues: issues(states: OPEN, first: 1) { totalCount }
        closedIssues: issues(states: CLOSED, first: 1) { totalCount }
      }
    }
    %[2]s
`

var appRepoFields = fmt.Sprintf(appRepoFieldsTemplate, itemsPerRepo, defaultBranchSelection)

// buildAppRepoQuery returns the GraphQL query and its variables for one
// batch of repos, aliasing each as r0, r1, ... since repository(owner:,
// name:) can only appear once per query under its own name. Variables
// carry every repo's owner/name rather than the query text, the same
// injection-avoidance reason every other query in this file uses
// variables for user-controlled values.
func buildAppRepoQuery(repos []*ghsdk.Repository) (string, map[string]any) {
	return buildAliasedQuery(repos, appRepoFields, true)
}

// decodeAppRepoBatch unpacks one buildAppRepoQuery response: its
// aliases (r0, r1, ...) are dynamic, so — unlike reposQueryResponse —
// there's no static struct to decode straight into. repos must be the
// same slice, in the same order, that produced the query being decoded.
func decodeAppRepoBatch(data json.RawMessage, repos []*ghsdk.Repository) ([]graphqlRepo, *dashboard.RateLimit, error) {
	var envelope map[string]json.RawMessage
	if err := json.Unmarshal(data, &envelope); err != nil {
		return nil, nil, fmt.Errorf("github: decode app repo batch: %w", err)
	}

	var rateLimit *dashboard.RateLimit
	if raw, ok := envelope["rateLimit"]; ok {
		var rl struct {
			Limit     int       `json:"limit"`
			Cost      int       `json:"cost"`
			Remaining int       `json:"remaining"`
			ResetAt   time.Time `json:"resetAt"`
		}
		if err := json.Unmarshal(raw, &rl); err == nil {
			rateLimit = &dashboard.RateLimit{Limit: rl.Limit, Remaining: rl.Remaining, ResetsAt: rl.ResetAt, Cost: rl.Cost}
		}
	}

	result := make([]graphqlRepo, 0, len(repos))
	for i, r := range repos {
		raw, ok := envelope[fmt.Sprintf("r%d", i)]
		if !ok || string(raw) == "null" {
			// GitHub answers null for a repo it can no longer find.
			continue
		}
		var repo graphqlRepo
		if err := json.Unmarshal(raw, &repo); err != nil {
			return nil, rateLimit, fmt.Errorf("github: decode app repo batch: %w", err)
		}
		repo.Name = r.GetName()
		repo.URL = r.GetHTMLURL()
		repo.Owner.Login = r.GetOwner().GetLogin()
		repo.Visibility = r.GetVisibility()
		repo.Stars, repo.Forks = r.GetStargazersCount(), r.GetForksCount()
		// An installation token has no viewer, so there's no role to read:
		// every repo in the listing is tracked at WRITE. Whether the Add
		// button works comes from the hooks call instead (fetchViaGraphQL),
		// since that's what the App's Webhooks permission actually gates.
		// isFork/isArchived are already filtered out before a repo reaches
		// this batch (fetchAppRepos), so both stay false here rather than
		// being asked of GraphQL a second time.
		repo.ViewerPermission = "WRITE"
		result = append(result, repo)
	}

	return result, rateLimit, nil
}

// SetVisibleRepos narrows what an installation client reads to the repos fn
// names (lower-case owner/name). A nil map means no one is linked, so nothing
// is filtered; an error fails the read, since showing every repo of the
// installation is what the filter exists to prevent.
func (c *Client) SetVisibleRepos(fn func(context.Context) (map[string]struct{}, error)) {
	c.visibleRepos = fn
}

// listAppRepos lists the repositories the App's installation can see, without
// the archived ones and forks, which the dashboard doesn't track, and without
// those the linked user can't read.
func (c *Client) listAppRepos(ctx context.Context) ([]*ghsdk.Repository, error) {
	candidates, err := c.listInstallationRepos(ctx)
	if err == nil {
		c.rememberListed(candidates)
	}
	if err != nil || c.visibleRepos == nil {
		return candidates, err
	}

	visible, err := c.visibleRepos(ctx)
	if err != nil {
		return nil, fmt.Errorf("github: read the repos the linked user can access: %w", err)
	}

	if visible == nil {
		return candidates, nil
	}

	kept := make([]*ghsdk.Repository, 0, len(candidates))
	for _, r := range candidates {
		if _, ok := visible[strings.ToLower(r.GetFullName())]; ok {
			kept = append(kept, r)
		}
	}

	return kept, nil
}

func (c *Client) listInstallationRepos(ctx context.Context) ([]*ghsdk.Repository, error) {
	const installPath = "/installation/repositories"

	var candidates []*ghsdk.Repository
	opts := &ghsdk.ListOptions{PerPage: perPage}
	for {
		page, resp, err := c.restClient.Apps.ListRepos(ctx, opts)
		if err != nil {
			return nil, c.restError(ctx, http.MethodGet, installPath, resp, err)
		}
		c.recordRESTSuccess(ctx, http.MethodGet, installPath, resp)
		for _, r := range page.Repositories {
			if r.GetArchived() || r.GetFork() {
				continue
			}
			candidates = append(candidates, r)
		}
		if resp.NextPage == 0 {
			return candidates, nil
		}
		opts.Page = resp.NextPage
	}
}

// fetchAppRepos discovers repositories for an App-installation client
// (c.appAuthenticated) the way fetchViaGraphQL's viewer-based discovery
// can't (#625): a GitHub App installation access token has no
// associated user, so GraphQL's viewer field — which reposQuery relies
// on for the token path — resolves to null for it. Go's json package
// silently no-ops unmarshalling JSON null into reposQueryResponse.Viewer
// (a non-pointer struct field), so that used to come back as a
// "successful," empty poll with no error anywhere. This instead lists
// the installation's own granted repos via REST GET
// /installation/repositories, then fetches each one's open pull
// requests/issues via a batched, aliased GraphQL query —
// repository(owner:,name:) has no such viewer restriction (FetchRepo,
// the webhook-delivery path, already relies on exactly that).
func (c *Client) fetchAppRepos(ctx context.Context, since *time.Time, listed []*ghsdk.Repository) ([]graphqlRepo, *dashboard.RateLimit, error) {
	candidates := listed
	if candidates == nil {
		var err error
		if candidates, err = c.listAppRepos(ctx); err != nil {
			return nil, nil, inRequest(dashboard.FailedRequestListing, err)
		}
	}

	return c.fetchRepoBatches(ctx, candidates, since)
}

// fetchRepoBatches fetches the pull requests, issues and default branch of the
// candidate repos in aliased batches of appRepoBatchSize.
func (c *Client) fetchRepoBatches(ctx context.Context, candidates []*ghsdk.Repository, since *time.Time) ([]graphqlRepo, *dashboard.RateLimit, error) {
	repos, rateLimit, err := c.fetchRepoBatchesUntagged(ctx, candidates, since)

	return repos, rateLimit, inRequest(dashboard.FailedRequestQuerying, err)
}

type graphqlRequestBody struct {
	Query     string         `json:"query"`
	Variables map[string]any `json:"variables,omitempty"`
}

type graphqlErrorEntry struct {
	Message string `json:"message"`
	// Type is where GitHub puts the error's kind in a real response
	// ("NOT_FOUND" for an issue that doesn't exist); Extensions.Type is the
	// GraphQL-spec place some servers use, kept as a fallback.
	Type       string `json:"type"`
	Extensions struct {
		Type string `json:"type"`
	} `json:"extensions"`
	// Path locates the field that failed. In an aliased query its first
	// element is the alias, which is how one failing branch is told apart
	// from a failure of the whole request.
	Path []any `json:"path"`
}

// alias is the top-level response key the error belongs to, or "" when it is
// not tied to one.
func (e graphqlErrorEntry) alias() string {
	if len(e.Path) == 0 {
		return ""
	}
	alias, _ := e.Path[0].(string)

	return alias
}

// isBranchFailure reports whether the error belongs to one requested branch,
// so the read goes on without it, rather than failing the whole request.
func (e graphqlErrorEntry) isBranchFailure(ctx context.Context, partial map[string]struct{}, header http.Header) bool {
	if _, requested := partial[e.alias()]; !requested || e.throttled(header) {
		return false
	}

	return !onlyPermanentPartial(ctx) || e.permanent()
}

// permanent reports whether the error is GitHub saying the thing is not there
// or not reachable for this caller, which it says the same way every time.
func (e graphqlErrorEntry) permanent() bool {
	switch graphqlErrorKind(cmp.Or(e.Type, e.Extensions.Type)) {
	case dashboard.ForgeErrorNotFound, dashboard.ForgeErrorUnauthorized:
		return true
	default:
		return false
	}
}

type onlyPermanentKey struct{}

// withOnlyPermanentPartial makes an aliased read treat a branch's error as that
// branch's alone only when it is a permanent one (not found, not allowed). Any
// other error fails the whole request, for a caller that cannot go on with a
// branch missing from the answer.
func withOnlyPermanentPartial(ctx context.Context) context.Context {
	return context.WithValue(ctx, onlyPermanentKey{}, true)
}

func onlyPermanentPartial(ctx context.Context) bool {
	on, _ := ctx.Value(onlyPermanentKey{}).(bool)

	return on
}

// throttled reports whether the error is GitHub limiting the caller. That is
// the whole request failing however deep its path points, so it is never
// treated as one branch's failure.
func (e graphqlErrorEntry) throttled(header http.Header) bool {
	if graphqlErrorKind(cmp.Or(e.Type, e.Extensions.Type)) == dashboard.ForgeErrorRateLimited {
		return true
	}
	_, ok := rateLimitShortMessage(header, e.Message)

	return ok
}

// graphqlStatusError records and returns the failure for a GraphQL call the
// server answered with a non-2xx status.
func (c *Client) graphqlStatusError(ctx context.Context, resp *http.Response) error {
	msg, rl := apiErrorDetail(resp)
	kind := dashboard.ForgeErrorRateLimited
	if _, ok := rateLimitShortMessage(rateLimitHeaders(resp), msg); !ok {
		kind = forgeErrorKindFromStatus(resp.StatusCode)
	}
	c.recordRequest(ctx, http.MethodPost, c.graphqlURL, resp.StatusCode, string(kind), rl)
	status, requestID := forgeFailure(resp)

	askedToWait := status != 0 && resp.Header.Get("Retry-After") != ""

	return &apiError{msg: "github: POST /graphql: " + msg, rateLimit: rl, kind: kind, status: status, requestID: requestID, askedToWait: askedToWait}
}

// graphqlQueryError records and returns the failure for a GraphQL call whose
// 200 response carried a query-level error.
func (c *Client) graphqlQueryError(ctx context.Context, resp *http.Response, entry graphqlErrorEntry) error {
	rl := rateLimitFromHeaders(resp.Header)
	msg := entry.Message
	kind := graphqlErrorKind(cmp.Or(entry.Type, entry.Extensions.Type))
	// GitHub sometimes reports rate limiting as a query-level error in
	// a 200 response rather than rejecting the request outright — the
	// same headers are usually still there, so this gets the same
	// short message and the same RateLimit reporting as the
	// HTTP-status failure path; when they're not (a secondary/abuse
	// limit — #360), rateLimitShortMessage's own content check still
	// catches it from msg itself.
	if short, ok := rateLimitShortMessage(resp.Header, msg); ok {
		msg = short
		kind = dashboard.ForgeErrorRateLimited
	}
	c.recordRequest(ctx, http.MethodPost, c.graphqlURL, resp.StatusCode, string(kind), rl)
	// A query-level error arrives with a 200, so there is no 5xx to carry,
	// only the request id.
	_, requestID := forgeFailure(resp)

	tooHeavy := kind != dashboard.ForgeErrorRateLimited && exceedsResourceLimits(entry)

	return &apiError{msg: "github: graphql: " + msg, rateLimit: rl, kind: kind, requestID: requestID, tooHeavy: tooHeavy}
}

// exceedsResourceLimits reports whether entry is GitHub's per-query resource
// limit, which is not the rate-limit budget. GitHub documents the limit but
// neither a type nor a message for it
// (https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api),
// so both the observed message and the type others report are matched.
func exceedsResourceLimits(entry graphqlErrorEntry) bool {
	return cmp.Or(entry.Type, entry.Extensions.Type) == "RESOURCE_LIMITS_EXCEEDED" ||
		strings.Contains(entry.Message, "Resource limits for this query exceeded")
}

// graphqlDo posts one GraphQL request and decodes its data into out.
// GitHub reports a request rejected before execution (bad auth, rate
// limiting) as a non-2xx status with the same error body REST uses; a
// query-level failure comes back as 200 with a populated "errors" array
// instead.
func (c *Client) graphqlDo(ctx context.Context, query string, variables map[string]any, out any) error {
	_, err := c.graphqlExec(ctx, query, variables, nil, out)

	return err
}

// graphqlMutate posts one GraphQL mutation, once. A mutation that failed after
// it was sent (a reply cut off, a 502, 503 or 504 from the edge) may still have
// been applied, so sending it again can answer "already enabled" for an action
// that worked. The caller sees the failure and decides; a read is the only
// thing graphqlExec sends again.
func (c *Client) graphqlMutate(ctx context.Context, mutation string, variables map[string]any) error {
	_, err := c.graphqlSend(ctx, mutation, variables, nil, nil)

	return err
}

// graphqlDoPartial is graphqlDo for an aliased query where one branch failing
// must not fail the rest. An error tied to one of the requested aliases is
// returned in failed, keyed by alias, while the other aliases decode into out as
// usual; an error tied to anything else (the rateLimit field, a malformed
// query) or a throttle is still the whole request failing.
func (c *Client) graphqlDoPartial(ctx context.Context, query string, variables map[string]any, aliases []string, out any) (map[string]struct{}, error) {
	requested := make(map[string]struct{}, len(aliases))
	for _, alias := range aliases {
		requested[alias] = struct{}{}
	}

	return c.graphqlExec(ctx, query, variables, requested, out)
}

// graphqlAttempts is how many times one GraphQL request is sent before the
// failure is returned, and graphqlRetryDelay the wait before the second try,
// doubling for the third (#3160). A blip of a few seconds on GitHub's side
// should not mark every repository stale.
const (
	graphqlAttempts   = 3
	graphqlRetryDelay = 200 * time.Millisecond
)

// transientFailure reports whether err is worth sending the request again: the
// connection failed outright, or GitHub's edge answered 502, 503 or 504. A bad
// token, a missing resource and a rate limit answer the same way every time.
func transientFailure(err error) bool {
	apiErr, ok := errors.AsType[*apiError](err)
	if !ok {
		return false
	}
	switch apiErr.status {
	case http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return true
	}

	return apiErr.status == 0 && apiErr.kind == dashboard.ForgeErrorUnreachable
}

// graphqlExec posts a read, sending it again after a transient failure.
// partial names the aliases whose errors are reported in the returned set
// rather than failing the call; nil makes every error fail it.
func (c *Client) graphqlExec(ctx context.Context, query string, variables map[string]any, partial map[string]struct{}, out any) (map[string]struct{}, error) {
	return c.graphqlRetrying(ctx, query, variables, partial, out, transientFailure)
}

// graphqlRetrying is graphqlExec with retry saying which failures are worth
// sending the request again for.
func (c *Client) graphqlRetrying(ctx context.Context, query string, variables map[string]any, partial map[string]struct{}, out any, retry func(error) bool) (map[string]struct{}, error) {
	delay := graphqlRetryDelay

	for attempt := 1; ; attempt++ {
		failed, err := c.graphqlSend(ctx, query, variables, partial, out)
		if err == nil || attempt == graphqlAttempts || !retry(err) {
			return failed, err
		}

		slog.Warn("github graphql request failed, trying again", "attempt", attempt, "error", err)
		select {
		case <-ctx.Done():
			return failed, err
		case <-c.waitFor(retryDelay(delay)):
		}
		delay *= 2
	}
}

func (c *Client) waitFor(d time.Duration) <-chan time.Time {
	if c.wait != nil {
		return c.wait(d)
	}

	return time.After(d)
}

// retryDelay is base with up to half of it added or taken away at random, so
// requests that failed together do not retry together (#3527).
func retryDelay(base time.Duration) time.Duration {
	return base/2 + rand.N(base+1) //nolint:gosec // jitter, not a secret
}

// graphqlSend posts the request once.
func (c *Client) graphqlSend(ctx context.Context, query string, variables map[string]any, partial map[string]struct{}, out any) (map[string]struct{}, error) {
	body, err := json.Marshal(graphqlRequestBody{Query: query, Variables: variables})
	if err != nil {
		return nil, fmt.Errorf("github: encode graphql request: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.graphqlURL, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("github: build graphql request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	// App-mode (c.appAuthenticated, #620) sets no header here at all — the
	// Transport httpClient itself was built with injects its own
	// Authorization on every request before it reaches the wire.
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}

	slog.Debug("github request", "method", http.MethodPost, "url", c.graphqlURL, "cursor", variables["cursor"])
	resp, err := c.httpClient.Do(req)
	if err != nil {
		failure := noResponse("github: POST /graphql", err)
		c.recordRequest(ctx, http.MethodPost, c.graphqlURL, 0, string(failure.kind), nil)

		return nil, failure
	}
	defer func() { _ = resp.Body.Close() }()
	if rl := rateLimitFromHeaders(resp.Header); rl != nil && rl.Limit > 0 {
		c.lastGraphQLRate.Store(rl)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, c.graphqlStatusError(ctx, resp)
	}

	var envelope struct {
		Data   json.RawMessage     `json:"data"`
		Errors []graphqlErrorEntry `json:"errors"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&envelope); err != nil {
		return nil, c.graphqlDecodeError(ctx, resp, err)
	}
	c.countGraphQLCost(ctx, envelope.Data)
	failed := make(map[string]struct{})
	for _, entry := range envelope.Errors {
		if !entry.isBranchFailure(ctx, partial, resp.Header) {
			return nil, c.graphqlQueryError(ctx, resp, entry)
		}
		failed[entry.alias()] = struct{}{}
	}
	c.recordRequest(ctx, http.MethodPost, c.graphqlURL, resp.StatusCode, requestlog.OutcomeSuccess, rateLimitFromHeaders(resp.Header))
	if out = target(out, resp); out == nil {
		return failed, nil
	}

	if err := json.Unmarshal(envelope.Data, out); err != nil {
		_ = resp.Body.Close() // reads the rest, so the length is the whole of it
		forgereply.Warn(ctx, dashboard.ForgeGitHub, http.MethodPost, "/graphql", resp, err)

		return nil, fmt.Errorf("github: decode graphql data: %w", err)
	}

	return failed, nil
}

// graphqlReply is an out for a caller that decodes the data a second time, so
// that it can warn about the reply that data came in.
type graphqlReply struct {
	into any
	resp *http.Response
}

// warn is for after the request has returned, when the body is closed.
func (r *graphqlReply) warn(ctx context.Context, err error) {
	forgereply.Warn(ctx, dashboard.ForgeGitHub, http.MethodPost, "/graphql", r.resp, err)
}

// target is what data decodes into, keeping resp where out asks for it.
func target(out any, resp *http.Response) any {
	reply, ok := out.(*graphqlReply)
	if !ok {
		return out
	}
	reply.resp = resp

	return reply.into
}

// graphqlDecodeError is the error of a reply that could not be decoded. One cut
// off or timed out while it was read got no complete response, so it is a
// no-response failure, held and retried like one (#4977). A body that arrived
// whole but is not JSON, or whose JSON stops short, stays unknown.
func (c *Client) graphqlDecodeError(ctx context.Context, resp *http.Response, err error) error {
	// FaultOf reads an unexpected EOF as a reset, as in repliedInFull.
	if !forgereply.Truncated(resp, err) && dashboard.FaultOf(err) != "" {
		c.recordRequest(ctx, http.MethodPost, c.graphqlURL, 0, string(dashboard.ForgeErrorUnreachable), nil)

		return noResponse("github: POST /graphql: read response", err)
	}
	c.recordRequest(ctx, http.MethodPost, c.graphqlURL, resp.StatusCode, string(dashboard.ForgeErrorUnknown), rateLimitFromHeaders(resp.Header))
	_ = resp.Body.Close() // reads the rest, so the length is the whole of it
	forgereply.Warn(ctx, dashboard.ForgeGitHub, http.MethodPost, "/graphql", resp, err)

	return fmt.Errorf("github: decode graphql response: %w", err)
}

// countGraphQLCost adds the rateLimit.cost a response reports to the stats.
// Every query this client sends asks for it at the top of data. A response
// without it, or a client without stats, costs nothing here.
func (c *Client) countGraphQLCost(ctx context.Context, data json.RawMessage) {
	if c.stats == nil || len(data) == 0 {
		return
	}
	var peek struct {
		RateLimit *struct {
			Cost int `json:"cost"`
		} `json:"rateLimit"`
	}
	if err := json.Unmarshal(data, &peek); err != nil || peek.RateLimit == nil {
		return
	}
	c.stats.AddCost(ctx, string(dashboard.ForgeGitHub), c.statsCredential, peek.RateLimit.Cost)
}

// sinceVariable formats since for the issues connection's own
// filterBy: {since: $since} argument — nil (not the zero time.Time)
// signals "no prior poll" all the way through to the GraphQL request,
// so a first-ever Fetch's $since is JSON null rather than some
// zero-value date that would filter almost every real issue out.
func sinceVariable(since *time.Time) any {
	if since == nil {
		return nil
	}

	return since.Format(time.RFC3339)
}

// unreachableResult turns a repo-discovery failure (either
// fetchTokenRepos or fetchAppRepos) into the ForgeHealth shape the
// dashboard's forge-health UI reads — shared so an App-installation
// client's errors get the same RateLimitGraphQL/ErrorKind treatment a
// token client's always have.
func (c *Client) unreachableResult(err error) dashboard.Result {
	health := dashboard.ForgeHealth{
		Forge: dashboard.ForgeGitHub, Reachable: false,
		Error: err.Error(), ErrorKind: dashboard.ForgeErrorUnknown,
	}
	if apiErr, ok := errors.AsType[*apiError](err); ok {
		health.RateLimitGraphQL = apiErr.rateLimit
		health.ErrorKind = apiErr.kind
		upstreamHealth(&health, apiErr)
	} else if clientErr, ok := errors.AsType[*dashboard.ClientError](err); ok {
		health.ErrorKind = clientErr.Kind
	}
	mapHealthError(&health)
	// The kind and status say what failed without the reply's text (#4977).
	slog.Warn("forge unreachable", "forge", dashboard.ForgeGitHub, "error_kind", health.ErrorKind, "status", health.UpstreamStatus, "error", err)
	health.RateLimitREST = c.lastRESTRate.Load()

	return dashboard.Result{Health: health}
}

// mapHealthError swaps the raw error text for the mapped wording for every
// kind, so request addresses, usernames and reply text never reach a client.
// An upstream failure keeps the status line upstreamHealth wrote, which holds
// neither. The callers log the underlying error.
func mapHealthError(h *dashboard.ForgeHealth) {
	if h.ErrorKind == dashboard.ForgeErrorUpstream && h.UpstreamStatus != 0 {
		return
	}
	h.Error = dashboard.HumanizeForgeError(h.ErrorKind)
}

// upstreamHealth names the 5xx GitHub answered with, in the error and in
// UpstreamStatus, when that is what failed: "GitHub returned 504 Gateway
// Timeout". It carries no request id or account text.
func upstreamHealth(h *dashboard.ForgeHealth, e *apiError) {
	if e.kind != dashboard.ForgeErrorUpstream || e.status == 0 {
		return
	}
	h.UpstreamStatus = e.status
	h.Error = fmt.Sprintf("GitHub returned %d %s", e.status, http.StatusText(e.status))
}

// fetchTokenRepos discovers repositories for a personal-access-token
// client via GraphQL's viewer field — every repo the token can push to,
// paginated. Unchanged by #625: this path never touched the App
// installation bug, since a token genuinely has a viewer. A page GitHub
// refuses as too heavy sends the whole read to fetchTokenReposInBatches.
func (c *Client) fetchTokenRepos(ctx context.Context, since *time.Time) ([]graphqlRepo, *dashboard.RateLimit, error) {
	var repos []graphqlRepo
	var rateLimit *dashboard.RateLimit
	var cursor *string

	for {
		var resp reposQueryResponse
		vars := map[string]any{"cursor": cursor, "since": sinceVariable(since)}
		if err := c.graphqlDo(ctx, reposQuery, vars, &resp); err != nil {
			if apiErr, ok := errors.AsType[*apiError](err); ok && apiErr.tooHeavy {
				slog.Warn("github refused a page of repositories as too heavy, reading them in batches", "error", err)

				return c.fetchTokenReposInBatches(ctx, since)
			}

			return nil, rateLimit, err
		}
		if resp.RateLimit != nil {
			rateLimit = &dashboard.RateLimit{
				Limit:     resp.RateLimit.Limit,
				Remaining: resp.RateLimit.Remaining,
				ResetsAt:  resp.RateLimit.ResetAt,
				Cost:      resp.RateLimit.Cost,
			}
			// #440: this call's own point price, not just what's left —
			// remaining/limit alone can't say whether a poll is cheap or
			// this account's own query shape is what's actually burning
			// the budget.
			slog.Info("github graphql rate limit", "cost", resp.RateLimit.Cost, "remaining", resp.RateLimit.Remaining, "limit", resp.RateLimit.Limit)
		}
		repos = append(repos, resp.Viewer.Repositories.Nodes...)
		if !resp.Viewer.Repositories.PageInfo.HasNextPage {
			break
		}
		endCursor := resp.Viewer.Repositories.PageInfo.EndCursor
		cursor = &endCursor
	}

	return repos, rateLimit, nil
}

// fetchTokenReposInBatches lists the token's repositories with the cheap probe
// query and reads the tracked ones in the batches an App installation uses,
// which are split further while GitHub refuses them (#6368).
func (c *Client) fetchTokenReposInBatches(ctx context.Context, since *time.Time) ([]graphqlRepo, *dashboard.RateLimit, error) {
	probed, rateLimit, err := c.probeTokenRepos(ctx)
	if err != nil {
		return nil, rateLimit, err
	}
	tracked := trackedProbed(probed)
	repos, batchLimit, err := c.fetchNamedRepos(ctx, tracked, since)
	if err != nil {
		return nil, cmp.Or(batchLimit, rateLimit), err
	}
	// The rest still counts as listed, as it does on the account-wide pages.
	for _, p := range probed {
		if len(trackedRepos([]graphqlRepo{p.repo})) == 0 {
			repos = append(repos, p.repo)
		}
	}

	return repos, cmp.Or(batchLimit, rateLimit), nil
}

// repoFrom maps a GraphQL repository onto the dashboard's repo row.
//
// probe is this poll's answer from the hooks listing for the repo. A GitHub
// App installation has no viewer role (its ViewerPermission is a placeholder),
// so for one the listing is what "can manage" means. It only proves Webhooks:
// read; write is confirmed when Add is used (see appPermissionMessage).
func repoFrom(fullName string, r graphqlRepo, probe hookProbe, appAuthenticated bool) dashboard.Repo {
	repo := dashboard.Repo{
		Forge:      dashboard.ForgeGitHub,
		FullName:   fullName,
		URL:        r.URL,
		LogoURL:    repoLogoURL(r),
		Visibility: normaliseVisibility(r.Visibility),
		Stars:      r.Stars,
		Forks:      r.Forks,
		HasWebhook: probe.has,
	}
	if appAuthenticated {
		repo.CanManageWebhooks = !probe.refused
		repo.WebhookLockedByConnection = probe.refused
	} else {
		repo.CanManageWebhooks = canManageWebhooks(r.ViewerPermission)
	}

	return repo
}

// normaliseVisibility maps the forge's word for a repository's visibility, in
// any case, onto the dashboard's; a value it doesn't know, or none, stays
// unset rather than guessed.
func normaliseVisibility(v string) dashboard.Visibility {
	switch dashboard.Visibility(strings.ToLower(v)) {
	case dashboard.VisibilityPublic:
		return dashboard.VisibilityPublic
	case dashboard.VisibilityPrivate:
		return dashboard.VisibilityPrivate
	case dashboard.VisibilityInternal:
		return dashboard.VisibilityInternal
	default:
		return ""
	}
}

// logoHost is the one host GitHub serves a custom social preview from (seen
// on cli/cli, vercel/next.js and sveltejs/svelte). Other githubusercontent.com
// hosts carry avatars, raw files and user images, none of them a repository
// logo, and the generated card is on opengraph.githubassets.com: neither is
// accepted.
const logoHost = "repository-images.githubusercontent.com"

// repoLogoURL is the repository's own logo, "" unless the maintainer
// uploaded one. GitHub always answers openGraphImageUrl, a generated card
// naming the repo when nothing was uploaded, so only usesCustomOpenGraphImage
// says the image is a deliberate logo. The URL must also be https on
// exactly that image host: an image from anywhere else is not shown.
func repoLogoURL(r graphqlRepo) string {
	if !r.UsesCustomOpenGraphImage {
		return ""
	}
	u, err := url.Parse(r.OpenGraphImageURL)
	if err != nil || u.Scheme != "https" || u.Hostname() != logoHost {
		return ""
	}

	return r.OpenGraphImageURL
}

// hookProbe is what one poll learned from a repo's hooks listing. refused is
// set only by a real refusal: 403 "Resource not accessible by integration"
// (the App lacks Webhooks) or 404 (the repo isn't in the installation). A
// server error, a rate limit, bad credentials or no listing at all say
// nothing about the permission, so they leave refused as it last was.
type hookProbe struct {
	has     bool
	id      int64
	refused bool
	// active is whether the hook that was found is switched on.
	active bool
	// events is the event list of the hook that was found; nil when has is false.
	events []string
}

// vouchesForChecks is whether the hook delivers finished checks, so a repo
// whose probe saw nothing change can be skipped: it exists, is switched on and
// subscribes to the check events. It says the hook is set up, not that
// deliveries arrive.
func (p hookProbe) vouchesForChecks() bool {
	return p.has && p.active && (slices.Contains(p.events, "check_run") || slices.Contains(p.events, "status"))
}

// seenHook is the part of a hook the repair decides from.
type seenHook struct {
	id     int64
	active bool
	events []string
	// at is when the hook was read, or for a PATCH when it answered.
	at time.Time
}

// WebhookEvents returns the events the app's own hook on fullName subscribes
// to, and whether the last check confirmed such a hook at all. A repo that
// was never checked, or whose last answer was no hook, is not confirmed.
func (c *Client) WebhookEvents(fullName string) ([]string, bool) {
	c.restoreHookChecks()
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()

	events, ok := c.ownHookEvents[fullName]

	return slices.Clone(events), ok
}

// WebhookGap implements dashboard.WebhookGapReporter.
func (c *Client) WebhookGap(fullName string) time.Time {
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()

	return c.hookGaps[fullName]
}

// noteHookGap records that fullName's changes may not have been delivered up to
// now. The caller holds c.hooksMu.
func (c *Client) noteHookGap(fullName string) {
	if c.hookGaps == nil {
		c.hookGaps = make(map[string]time.Time)
	}
	c.hookGaps[fullName] = time.Now()
}

// delivered returns the events the hook sends. A switched-off hook sends none,
// whatever it subscribes to.
func (p hookProbe) delivered() []string {
	if !p.active {
		return nil
	}

	return p.events
}

// noteOwnHook remembers what a successful hooks listing found for fullName. It
// reports whether it did: a read older than what is remembered is ignored.
func (c *Client) noteOwnHook(fullName string, hook *hookProbe, readAt time.Time) bool {
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()

	if cur, ok := c.ownHookSeen[fullName]; ok && cur.at.After(readAt) {
		return false
	}

	if hook == nil || !hook.has || !dashboard.DeliversDetails(hook.delivered()) {
		c.noteHookGap(fullName)
	}
	if hook == nil || !hook.has {
		delete(c.ownHookEvents, fullName)
		delete(c.ownHookSeen, fullName)

		return true
	}
	if c.ownHookSeen == nil {
		c.ownHookSeen = make(map[string]seenHook)
	}
	c.ownHookSeen[fullName] = seenHook{id: hook.id, active: hook.active, events: hook.events, at: readAt}
	if c.ownHookEvents == nil {
		c.ownHookEvents = make(map[string][]string)
	}
	c.ownHookEvents[fullName] = hook.delivered()

	return true
}

// CredentialLabel implements dashboard.CredentialLabeler: the label this
// client's calls are counted under. It never carries the token.
func (c *Client) CredentialLabel() string { return c.statsCredential }

const integrationRefusal = "Resource not accessible by integration"

// isIntegrationRefusal reports whether err carries GitHub's answer to an App
// installation that lacks a permission. It is the one place the text is matched.
func isIntegrationRefusal(err error) bool {
	return strings.Contains(err.Error(), integrationRefusal)
}

// appPermissionMessage is the refusal text for a webhook write an App's
// installation was refused: it names the permission, not a token.
const appPermissionMessage = "This GitHub App can't write webhooks on this repo. " +
	"Under its Repository permissions, set Webhooks (Read and write), " +
	"then accept the change on the installation."

// refusesHooks reports whether err from a hooks call is the connection's own
// refusal rather than an unrelated failure.
func refusesHooks(err error) bool {
	clientErr, ok := errors.AsType[*dashboard.ClientError](asClientError(err))
	if !ok {
		return false
	}

	return clientErr.Kind == dashboard.ForgeErrorNotFound ||
		(clientErr.Kind == dashboard.ForgeErrorUnauthorized && isIntegrationRefusal(err))
}

// trackedRepos keeps the repos the dashboard follows: not archived, not a
// fork, and ones the credential can write to.
func trackedRepos(repos []graphqlRepo) []graphqlRepo {
	tracked := make([]graphqlRepo, 0, len(repos))
	for _, r := range repos {
		if r.IsArchived || r.IsFork || !hasWriteAccess(r.ViewerPermission) {
			continue
		}
		tracked = append(tracked, r)
	}

	return tracked
}

func (c *Client) fetchPlanned(ctx context.Context, plan *refreshPlan, since *time.Time) ([]graphqlRepo, *dashboard.RateLimit, error) {
	switch {
	case plan.partial():
		repos, rateLimit, err := c.fetchNamedRepos(ctx, plan.changed, since)

		return repos, cmp.Or(rateLimit, plan.rateLimit), inRequest(dashboard.FailedRequestQuerying, err)
	case c.appAuthenticated:
		var listed []*ghsdk.Repository
		if plan != nil {
			listed = plan.candidates
		}

		return c.fetchAppRepos(ctx, since, listed)
	default:
		// One viewer query lists and queries together, so a failure of it is
		// called a listing: the repositories could not be read at all.
		repos, rateLimit, err := c.fetchTokenRepos(ctx, since)

		return repos, rateLimit, inRequest(dashboard.FailedRequestListing, err)
	}
}

func (c *Client) fetchViaGraphQL(ctx context.Context) dashboard.Result {
	// Captured before the query runs, not after: an issue that changes
	// mid-poll needs an updatedAt at or after the *next* poll's own
	// since, or it's silently missed forever — using the end time
	// instead would leave exactly that gap.
	pollStartedAt, readsBefore := time.Now().UTC(), c.issueState.readsSoFar()

	// With a webhook path the refresh probes first (one cheap query), so it
	// has each repo's stamp from before the fetch and can skip the unchanged.
	plan := c.planRefresh(ctx)
	since := c.issueState.since()
	if plan.partial() || c.unreadSinceRestore(plan) {
		since = c.issueState.sinceFor(namesOf(plan.changed))
	}

	repos, rateLimit, err := c.fetchPlanned(ctx, plan, since)
	if err != nil {
		return c.unreachableResult(err).FailedBy(requestOf(err), asClientError(err))
	}
	listed := c.listedRepos(repos, plan)
	read, refused, refusal := withoutRefused(trackedRepos(repos))
	// With nothing read and nothing skipped there is no refresh to report.
	if len(read) == 0 && refusal != nil && (plan == nil || len(plan.skipped) == 0) {
		return c.unreachableResult(refusal).FailedBy(dashboard.FailedRequestQuerying, asClientError(refusal))
	}

	c.pruneHookChecks(ctx, listed)
	// tracked is every repo the dashboard follows; fetched is the ones whose
	// pull requests and issues this refresh read (all of them unless the plan
	// skipped some).
	tracked := trackedRepos(repos)
	fetched := read
	if plan != nil {
		tracked = plan.trackedRepos()
	}
	advisoriesDone := c.startAdvisories(ctx, fetched)
	var probes map[string]hookProbe
	if plan != nil {
		probes = plan.hooks
	} else {
		probes = c.checkWebhooks(ctx, tracked)
	}
	issuesByRepo := c.reconcileIssues(ctx, fetched, since != nil)
	// Before the issue state and stamps are saved: a repo whose pull requests
	// could not be read in full must look unread, so the next poll fetches it
	// again instead of skipping it as unchanged.
	fetched, incompletePulls := c.completePullRequests(ctx, fetched, issuesByRepo)
	overlapped := c.issueState.commit(pollStartedAt, readsBefore, namesOfRepos(fetched), issuesByRepo, namesOfRepos(tracked))
	c.recordStamps(plan, keysOf(issuesByRepo), overlapped)

	result := dashboard.Result{Health: dashboard.ForgeHealth{
		Forge:            dashboard.ForgeGitHub,
		Reachable:        true,
		RateLimitGraphQL: rateLimit,
		RateLimitREST:    c.lastRESTRate.Load(),
		RepoCount:        len(tracked),
	}}
	if plan != nil {
		result.Unchanged = plan.skipped
		result.FailedRepos = plan.missingFrom(fetched)
	}
	result.FailedRepos = withFailedPullRequests(result.FailedRepos, append(incompletePulls, refused...))
	c.withCheckedCommits(ctx, fetched)
	c.withNewestRuns(ctx, fetched)
	advisories := <-advisoriesDone
	result.Repos = c.repoRows(tracked, probes)
	c.appendFetched(ctx, &result, fetched, issuesByRepo, advisories)

	return result
}

// listedRepos is every repo this poll listed, warning when there is none.
//
// A successful poll that discovers zero repos is exactly how #625
// shipped invisible: HTTP 200, no GraphQL errors, Reachable: true,
// and nothing in the logs at any LOG_LEVEL hinting the credential
// isn't actually seeing anything. Surfaced at Warn (visible at the
// default Info level, not only under debug) so an operator sees a
// working-but-empty poll without having to change LOG_LEVEL.
func (c *Client) listedRepos(repos []graphqlRepo, plan *refreshPlan) []graphqlRepo {
	listed := repos
	if plan != nil {
		listed = plan.listed
	}
	if len(listed) == 0 {
		slog.Warn("github fetch returned no repositories", "forge", dashboard.ForgeGitHub, "appAuthenticated", c.appAuthenticated)
	}

	return listed
}

// completePullRequests gives each repo whose open pull requests are more than
// the batched page held all of them (#5425), the way reconcileIssues does for
// issues. A repo whose full read fails is left out of what comes back and
// named in the second result and dropped from issuesByRepo: a short page shown as if it were all there is
// would drop the older rows, where a failed repo keeps its last good ones.
func (c *Client) completePullRequests(ctx context.Context, fetched []graphqlRepo, issuesByRepo map[string][]dashboard.Issue) (complete []graphqlRepo, failed []string) {
	complete = make([]graphqlRepo, len(fetched))
	copy(complete, fetched)
	ok := make([]bool, len(fetched))
	var wg sync.WaitGroup
	sem := make(chan struct{}, dashboard.DefaultMaxConcurrency)
	for i, r := range complete {
		ok[i] = true
		if len(r.PullRequests.Nodes) >= r.PullRequestsTotal.TotalCount {
			continue
		}
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			fullName := r.Owner.Login + "/" + r.Name
			pulls, err := c.readPullRequestPages(ctx, r.Owner.Login, r.Name, fullName, "")
			if err != nil {
				slog.Warn("github full pull request read failed", "repo", fullName, "error", err)
				ok[i] = false

				return
			}
			complete[i].PullRequests.Nodes = pulls
		}()
	}
	wg.Wait()

	kept := complete[:0]
	for i, r := range complete {
		if ok[i] {
			kept = append(kept, r)

			continue
		}
		failed = append(failed, r.Owner.Login+"/"+r.Name)
		delete(issuesByRepo, r.Owner.Login+"/"+r.Name)
	}

	return kept, failed
}

// withFailedPullRequests adds the repos whose pull requests could not be read
// in full, or at all, to failed, unless one is named there already. The whole repo is
// left out of the poll, so all three of its parts are flagged.
func withFailedPullRequests(failed []dashboard.FailedRepo, names []string) []dashboard.FailedRepo {
	for _, name := range names {
		named := false
		for i := range failed {
			if failed[i].FullName == name {
				failed[i].PullRequests = true
				failed[i].Issues = true
				failed[i].MainBranch = true
				named = true
			}
		}
		if !named {
			failed = append(failed, dashboard.FailedRepo{FullName: name, PullRequests: true, Issues: true, MainBranch: true})
		}
	}

	return failed
}

// appendFetched adds the pull requests, issues and main branches of the repos
// this refresh read, then settles the checks those pull requests left open.
func (c *Client) appendFetched(ctx context.Context, res *dashboard.Result, fetched []graphqlRepo, issuesByRepo map[string][]dashboard.Issue, advisories map[string]*dashboard.Advisories) {
	var behindChecks []behindCheck
	var unreported []missingRequiredCheck
	var nodes []graphqlPullRequest
	for _, r := range fetched {
		nodes = append(nodes, r.PullRequests.Nodes...)
	}
	c.settleHeadChecks(ctx, nodes)
	for _, r := range fetched {
		fullName := r.Owner.Login + "/" + r.Name

		for _, p := range r.PullRequests.Nodes {
			c.notePullRequestStatuses(fullName, p)
			res.PullRequests = append(res.PullRequests, mapPullRequest(fullName, p))
			withPullRequestCounts(&res.PullRequests[len(res.PullRequests)-1], mapMilestones(r.Milestones.Nodes))
			res.PullRequests[len(res.PullRequests)-1].AutoMergeByAutomation = c.armedByAutomation(p.AutoMergeRequest)
			c.annotateMergeFacts(ctx, &res.PullRequests[len(res.PullRequests)-1], r.Owner.Login, r.Name, mergeFactsOf(r.graphqlMergeSettings, r.DefaultBranchRef), p)
			unreported = appendUnreported(unreported, res.PullRequests, r.Owner.Login, r.Name, p)
			if ambiguousMergeState(p.MergeStateStatus) {
				behindChecks = append(behindChecks, behindCheck{
					prIndex: len(res.PullRequests) - 1,
					owner:   r.Owner.Login,
					name:    r.Name,
					number:  p.Number,
					headOid: p.HeadRefOid,
				})
			}
		}
		res.Issues = append(res.Issues, issuesByRepo[fullName]...)
		c.noteBranchStatuses(fullName, r.DefaultBranchRef)
		res.MainBranches = append(res.MainBranches, withAdvisories(mainBranchFrom(fullName, r.URL, r.LatestRelease, r.DefaultBranchRef), advisories[fullName]))
	}
	c.resolveAmbiguousBehind(ctx, res.PullRequests, behindChecks)
	c.settleUnreportedRequiredChecks(ctx, res.PullRequests, unreported)
	c.annotateUpToDateRule(ctx, res.PullRequests)
}

func namesOf(repos []probedRepo) []string {
	out := make([]string, 0, len(repos))
	for _, r := range repos {
		out = append(out, r.fullName())
	}

	return out
}

func namesOfRepos(repos []graphqlRepo) []string {
	out := make([]string, 0, len(repos))
	for _, r := range repos {
		out = append(out, r.Owner.Login+"/"+r.Name)
	}

	return out
}

func keysOf(m map[string][]dashboard.Issue) map[string]bool {
	out := make(map[string]bool, len(m))
	for k := range m {
		out[k] = true
	}

	return out
}

// checkWebhooks calls HasWebhook for every tracked repo concurrently,
// bounded the same way GenericSource.Fetch bounds its own per-repo
// calls — GraphQL already batched PRs/issues into the single query
// above, so this is the one place fetchViaGraphQL still makes a REST
// call per repo. Returns an empty map without calling GitHub at all
// when no webhook path is configured.
func (c *Client) checkWebhooks(ctx context.Context, repos []graphqlRepo) map[string]hookProbe {
	ctx = apistats.WithKind(ctx, apistats.KindHookMaintenance)
	result := make(map[string]hookProbe, len(repos))
	if c.webhookPath == "" {
		return result
	}
	c.restoreHookChecks()

	var mu sync.Mutex
	sem := make(chan struct{}, dashboard.DefaultMaxConcurrency)
	var wg sync.WaitGroup

	for _, r := range repos {
		wg.Add(1)
		go func(r graphqlRepo) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			fullName := r.Owner.Login + "/" + r.Name
			if c.hooksDenied(fullName) {
				// Another repo's refusal may have landed after this one
				// was queued: an app-wide denial locks it too, so the
				// verdict doesn't depend on which call ran first.
				refused := c.lastRefused(fullName) || (c.appAuthenticated && c.hooksDeniedEverywhere())
				mu.Lock()
				result[fullName] = hookProbe{refused: refused}
				mu.Unlock()

				return
			}
			probe := c.probeOwnHook(ctx, r.Owner.Login, r.Name)
			mu.Lock()
			result[fullName] = probe
			mu.Unlock()
		}(r)
	}
	wg.Wait()

	return result
}

// probeOwnHook lists owner/name's hooks and reports the app's own, with the
// events it subscribes to. A failed listing keeps what was last known about
// the events, since it says nothing about them.
func (c *Client) probeOwnHook(ctx context.Context, owner, name string) hookProbe {
	fullName := owner + "/" + name
	readAt := time.Now()
	hook, err := c.findOwnHook(ctx, owner, name, c.webhookPath)
	dashboard.ReportHookCheck(ctx, dashboard.ForgeGitHub, fullName, asClientError(err))
	if err != nil {
		c.logHooksFailure(fullName, err)

		probe := hookProbe{refused: c.noteRefused(fullName, refusesHooks(err), true)}
		if refusesHooks(err) {
			// Only a real refusal is an answer worth keeping; any other
			// failure says nothing.
			c.saveHookCheck(fullName, probe)
		}

		return probe
	}
	probe := hookProbe{has: hook != nil, refused: c.noteRefused(fullName, false, false)}
	if hook != nil {
		probe.id = hook.GetID()
		probe.events = hook.Events
		probe.active = hook.GetActive()
	}
	if c.noteOwnHook(fullName, &probe, readAt) {
		c.saveHookCheck(fullName, probe)
	}

	return probe
}

// logHooksFailure logs a failed hooks listing at the level its cause calls for
// and remembers a denial.
func (c *Client) logHooksFailure(fullName string, err error) {
	denied, first := c.noteHooksDenial(fullName, err)
	switch {
	case first:
		slog.Warn("webhook checks paused: this credential can't read repo hooks, asking again in an hour", "forge", dashboard.ForgeGitHub, "repo", fullName, "error", err)
	case denied:
		slog.Debug("webhook check refused", "forge", dashboard.ForgeGitHub, "repo", fullName, "error", err)
	default:
		slog.Warn("webhook check failed", "forge", dashboard.ForgeGitHub, "repo", fullName, "error", err)
	}
}

// noteRefused records whether repo's hooks listing was refused by the
// connection, and returns the verdict to show. A failed call that wasn't a
// refusal (failed && !refused) keeps the previous verdict: it says nothing
// about the permission.
func (c *Client) noteRefused(repo string, refused, failed bool) bool {
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()

	if failed && !refused {
		return c.refusedRepo[repo]
	}
	if c.refusedRepo == nil {
		c.refusedRepo = map[string]bool{}
	}
	c.refusedRepo[repo] = refused

	return refused
}

func (c *Client) lastRefused(repo string) bool {
	c.hooksMu.Lock()
	defer c.hooksMu.Unlock()

	return c.refusedRepo[repo]
}

// reviewFromGraphQL maps the three review fields onto a ReviewState, or
// nil when the response carried none. approvals and changes come from
// latestReviews, GitHub's latest review per user (first: 10, so a PR with
// more reviewers than that undercounts). A null reviewDecision means no
// branch protection requires a review, so the decision is derived from
// the same counts rather than reported as unknown.
func reviewFromGraphQL(p graphqlPullRequest) *dashboard.ReviewState {
	if p.ReviewRequests == nil || p.LatestReviews == nil {
		return nil
	}

	var approvals, changes int
	for _, n := range p.LatestReviews.Nodes {
		switch n.State {
		case "APPROVED":
			approvals++
		case "CHANGES_REQUESTED":
			changes++
		}
	}
	requested := p.ReviewRequests.TotalCount

	decision := dashboard.DeriveReviewDecision(approvals, changes, requested)
	if p.ReviewDecision != nil {
		switch *p.ReviewDecision {
		case "APPROVED":
			decision = dashboard.ReviewApproved
		case "CHANGES_REQUESTED":
			decision = dashboard.ReviewChangesRequested
		case "REVIEW_REQUIRED":
			decision = dashboard.ReviewRequired
		}
	}

	return &dashboard.ReviewState{Decision: decision, Approvals: approvals, RequestedReviewers: requested}
}

// reviewThreadCounts is how many review comments the pull request has and how
// many of its review threads are still open (#1335). Conversation comments
// aren't threads and aren't counted.
func reviewThreadCounts(p graphqlPullRequest) (comments, unresolved int) {
	if p.ReviewThreads == nil {
		return 0, 0
	}
	for _, thread := range p.ReviewThreads.Nodes {
		comments += thread.Comments.TotalCount
		if !thread.IsResolved {
			unresolved++
		}
	}

	return comments, unresolved
}

// conversationCount is how many ordinary comments the pull request has (#1953).
func conversationCount(p graphqlPullRequest) int {
	if p.Comments == nil {
		return 0
	}

	return p.Comments.TotalCount
}

// lastCommentAt is when the newest comment was written, conversation or
// review, or nil when there is none (#4539). Review comments come from the
// first 30 threads, like their count.
func lastCommentAt(p graphqlPullRequest) *time.Time {
	var newest time.Time
	consider := func(at time.Time) {
		if at.After(newest) {
			newest = at
		}
	}
	if p.NewestConversation != nil {
		for _, n := range p.NewestConversation.Nodes {
			consider(n.CreatedAt)
		}
	}
	if p.ReviewThreads != nil {
		for _, thread := range p.ReviewThreads.Nodes {
			if thread.Newest == nil {
				continue
			}
			for _, n := range thread.Newest.Nodes {
				consider(n.CreatedAt)
			}
		}
	}
	if newest.IsZero() {
		return nil
	}

	return &newest
}

// graphqlRef is a branch and the commit it points at.
type graphqlRef struct {
	Target struct {
		Oid string `json:"oid"`
	} `json:"target"`
}

// tip is the commit r points at, empty when there is no branch.
func (r *graphqlRef) tip() string {
	if r == nil {
		return ""
	}

	return r.Target.Oid
}

func mapPullRequest(fullName string, p graphqlPullRequest) dashboard.PullRequest {
	comments, unresolved := reviewThreadCounts(p)
	ci := ciFromRollup(p.Commits.Nodes)
	awaitingApproval := awaitingApprovalOf(p.Commits.Nodes)
	failingOnlyForApproval := failingOnlyForApprovalOf(p.Commits.Nodes)
	runAwaiting := runAwaitingApprovalOf(p.Commits.Nodes, p.HeadRefOid, awaitingApproval)
	checks := checkCountsOf(p.Commits.Nodes)
	if rollupIsOfAnotherCommit(p.Commits.Nodes, p.HeadRefOid) {
		slog.Debug("github rollup is of an earlier commit, reading pending", "forge", dashboard.ForgeGitHub, "repo", fullName,
			"number", p.Number, "head", p.HeadRefOid, "rollup_commit", p.Commits.Nodes[0].Commit.Oid)
		ci = dashboard.CIPending
		// The earlier commit's counts say nothing about the head's checks.
		checks = dashboard.CheckCounts{}
		awaitingApproval = false
		failingOnlyForApproval = false
	}

	return dashboard.PullRequest{
		Forge:                    dashboard.ForgeGitHub,
		Repo:                     fullName,
		Number:                   p.Number,
		Title:                    p.Title,
		Milestone:                p.Milestone,
		URL:                      p.URL,
		Author:                   authorLogin(p.Author),
		EditedByOthers:           editedByOthers(p),
		AuthorAvatarURL:          authorAvatarURL(p.Author),
		Draft:                    p.IsDraft,
		Labels:                   labelsFromNodes(p.Labels.Nodes),
		CreatedAt:                p.CreatedAt,
		UpdatedAt:                p.UpdatedAt,
		CI:                       ci,
		Checks:                   checks,
		MergeStatus:              mergeStatusFromGraphQL(p.MergeStateStatus),
		MergeRaw:                 dashboard.MergeRaw{MergeState: p.MergeStateStatus},
		AwaitingWorkflowApproval: awaitingApproval,
		RunAwaitingApproval:      runAwaiting,
		FailingOnlyForApproval:   failingOnlyForApproval,
		Behind:                   p.MergeStateStatus == "BEHIND",
		HeadSHA:                  p.HeadRefOid,
		BaseBranch:               p.BaseRefName,
		BaseSHA:                  p.BaseRef.tip(),
		HeadBranch:               p.HeadRefName,
		CrossRepository:          p.IsCrossRepository,

		RenovateRebaseRequested: dashboard.RebaseCheckboxOf(p.Body) == dashboard.RebaseCheckboxTicked,
		Empty:                   p.Additions == 0 && p.Deletions == 0 && p.ChangedFiles == 0,
		AutoMergeEnabled:        new(p.AutoMergeRequest != nil),
		AutoMergeHeldBy:         heldByForge(p.AutoMergeRequest != nil),
		AutoMergeAllowed:        p.ViewerCanEnableAutoMerge,
		Review:                  reviewFromGraphQL(p),

		RequestedReviewerLogins: requestedReviewerLoginsFromGraphQL(p),
		ClosesIssues:            closingIssuesFromGraphQL(p),
		MentionsIssues:          mentionsIn(p.Title, p.Body, p.URL, p.Number, fullName),
		RefsIssues:              refsIn(p.Title, p.Body, p.URL, p.Number, fullName),
		ReviewComments:          comments,
		ConversationComments:    conversationCount(p),
		LastCommentAt:           lastCommentAt(p),
		UnresolvedThreads:       &unresolved,
	}
}

// closingIssuesFromGraphQL lists the issues GitHub says p closes on merge.
// Never nil.
func closingIssuesFromGraphQL(p graphqlPullRequest) []dashboard.IssueRef {
	refs := []dashboard.IssueRef{}
	if p.ClosingIssuesReferences == nil {
		return refs
	}
	for _, n := range p.ClosingIssuesReferences.Nodes {
		if n.Number > 0 && n.URL != "" {
			refs = append(refs, dashboard.IssueRef{Repo: n.Repository.NameWithOwner, Number: n.Number, URL: n.URL, State: issueStateFromGraphQL(n.State)})
		}
	}

	return refs
}

// issueStateFromGraphQL maps GitHub's OPEN and CLOSED; anything else, or
// nothing, is unknown.
func issueStateFromGraphQL(state string) dashboard.IssueState {
	switch state {
	case "OPEN":
		return dashboard.IssueStateOpen
	case "CLOSED":
		return dashboard.IssueStateClosed
	default:
		return dashboard.IssueStateUnknown
	}
}

// mentionsIn lists the issues and pull requests a pull request's title and
// description mention without closing them. GitHub has no field for it, so
// the text is read the way GitHub links references. Never nil.
func mentionsIn(title, body, pageURL string, number int, fullName string) []dashboard.IssueRef {
	base := dashboard.WebBase(pageURL, fullName)
	if base == "" {
		base = "https://github.com"
	}

	return dashboard.MentionedIssueRefs(dashboard.ForgeGitHub, title, body, fullName, number, base)
}

// refsIn lists the issues a pull request's title and description reference
// with Refs, Related to or See. Never nil.
func refsIn(title, body, pageURL string, number int, fullName string) []dashboard.IssueRef {
	base := dashboard.WebBase(pageURL, fullName)
	if base == "" {
		base = "https://github.com"
	}

	return dashboard.ReferencedIssueRefs(dashboard.ForgeGitHub, title, body, fullName, number, base)
}

// requestedReviewerLoginsFromGraphQL lists the logins of the users asked to
// review p. A team request has no login and is skipped. Never nil.
func requestedReviewerLoginsFromGraphQL(p graphqlPullRequest) []string {
	logins := []string{}
	if p.ReviewRequests == nil {
		return logins
	}
	for _, n := range p.ReviewRequests.Nodes {
		if n.RequestedReviewer.Login != "" {
			logins = append(logins, n.RequestedReviewer.Login)
		}
	}

	return logins
}

// ambiguousMergeState reports whether status alone can't say if a PR is
// behind its base. Only BEHIND is reliable, and only in the positive: every
// other status can co-occur with the branch also genuinely being behind.
// GitHub collapses that out of mergeStateStatus when another block applies
// (#495) and, for CLEAN, whenever the repo doesn't require branches to be
// up to date (#1183). The lookup this triggers is one batched request for
// the whole refresh, which GitHub costs at one GraphQL point however many
// PRs it covers.
func ambiguousMergeState(status string) bool {
	return status != "BEHIND"
}

// behindCheck names one PR resolveAmbiguousBehind still needs to settle
// via an actual base/head comparison, rather than trusting
// mergeStateStatus for it.
type behindCheck struct {
	prIndex int
	owner   string
	name    string
	number  int
	headOid string
}

// behindComparison is one aliased branch of buildBehindCompareQuery's own
// response shape — every alias shares this exact shape, so a single type
// decodes all of them via map[string]behindComparison.
//
// The alias (pr0, pr1, ...) IS the repository field, so each value starts
// at pullRequest — there is no "repository" key inside it (#665). An
// earlier version of this struct added that level, which decoded every
// real response to behindBy 0 and silently disabled the #495 fix.
type behindComparison struct {
	PullRequest struct {
		BaseRef struct {
			Compare struct {
				BehindBy int `json:"behindBy"`
			} `json:"compare"`
		} `json:"baseRef"`
	} `json:"pullRequest"`
}

// buildBehindCompareQuery batches checks into one GraphQL request, one
// aliased branch per PR, each using GitHub's Ref.compare (confirmed live
// via schema introspection: PullRequest.baseRef is a Ref, and Ref.compare
// returns behindBy) — the one comparison mergeStateStatus can't reliably
// give on its own. Aliased rather than a list argument because compare's
// headRef differs per PR and GraphQL has no way to loop server-side.
func buildBehindCompareQuery(checks []behindCheck) (string, map[string]any) {
	var query strings.Builder
	vars := make(map[string]any, len(checks)*4)

	query.WriteString("query(")
	for i, chk := range checks {
		fmt.Fprintf(&query, "$owner%d: String!, $name%d: String!, $number%d: Int!, $head%d: String!, ", i, i, i, i)
		vars[fmt.Sprintf("owner%d", i)] = chk.owner
		vars[fmt.Sprintf("name%d", i)] = chk.name
		vars[fmt.Sprintf("number%d", i)] = chk.number
		vars[fmt.Sprintf("head%d", i)] = chk.headOid
	}
	query.WriteString(") {\n  rateLimit { cost }\n")
	for i := range checks {
		fmt.Fprintf(&query, `  pr%[1]d: repository(owner: $owner%[1]d, name: $name%[1]d) {
    pullRequest(number: $number%[1]d) {
      baseRef {
        compare(headRef: $head%[1]d) {
          behindBy
        }
      }
    }
  }
`, i)
	}
	query.WriteString("}")

	return query.String(), vars
}

// resolveAmbiguousBehind patches prs[chk.prIndex].Behind for every check,
// using one batched request, skipped when checks is empty (every PR is
// already BEHIND, or none is open). A failed
// request degrades to leaving Behind at its mergeStateStatus-derived
// value rather than failing the whole fetch, the same shape checkWebhooks
// already uses for its own secondary calls.
func (c *Client) resolveAmbiguousBehind(ctx context.Context, prs []dashboard.PullRequest, checks []behindCheck) {
	if len(checks) == 0 {
		return
	}

	query, vars := buildBehindCompareQuery(checks)
	var resp map[string]behindComparison
	if err := c.graphqlDo(ctx, query, vars, &resp); err != nil {
		slog.Warn("github behind-check failed", "forge", dashboard.ForgeGitHub, "error", err)

		return
	}

	for i, chk := range checks {
		cmp, ok := resp[fmt.Sprintf("pr%d", i)]
		if !ok {
			continue
		}
		if cmp.PullRequest.BaseRef.Compare.BehindBy > 0 {
			prs[chk.prIndex].Behind = true
		}
	}
}

func mapIssue(fullName string, i graphqlIssue) dashboard.Issue {
	return dashboard.Issue{
		Forge:           dashboard.ForgeGitHub,
		Repo:            fullName,
		Number:          i.Number,
		Title:           i.Title,
		URL:             i.URL,
		Author:          authorLogin(i.Author),
		AuthorAvatarURL: authorAvatarURL(i.Author),
		Labels:          labelsFromNodes(i.Labels.Nodes),
		CreatedAt:       i.CreatedAt,
		UpdatedAt:       i.UpdatedAt,
		Milestone:       mapMilestone(i.Milestone),
		SubIssues:       i.SubIssues.progress(),
	}
}

func mapMilestone(m *graphqlMilestone) *dashboard.Milestone {
	if m == nil {
		return nil
	}

	open, closed := m.OpenIssueCount, m.ClosedIssueCount
	if m.OpenIssues != nil && m.ClosedIssues != nil {
		open, closed = m.OpenIssues.TotalCount, m.ClosedIssues.TotalCount
	}

	return &dashboard.Milestone{
		Number:      m.Number,
		Title:       m.Title,
		State:       dashboard.MilestoneState(strings.ToLower(m.State)),
		DueOn:       dashboard.DueDate(m.DueOn),
		OpenCount:   open,
		ClosedCount: closed,
		URL:         m.URL,
	}
}

func mapMilestones(nodes []graphqlMilestone) []*dashboard.Milestone {
	out := make([]*dashboard.Milestone, 0, len(nodes))
	for i := range nodes {
		out = append(out, mapMilestone(&nodes[i]))
	}

	return out
}

// withIssueCounts gives each issue's milestone the issue-only counts of the
// repository's own milestone read beside it.
func withIssueCounts(issues []dashboard.Issue, milestones []*dashboard.Milestone) {
	byNumber := make(map[int]*dashboard.Milestone, len(milestones))
	for _, m := range milestones {
		byNumber[m.Number] = m
	}
	for i := range issues {
		if issues[i].Milestone == nil {
			continue
		}
		if m, ok := byNumber[issues[i].Milestone.Number]; ok {
			counted := *issues[i].Milestone
			counted.OpenCount, counted.ClosedCount = m.OpenCount, m.ClosedCount
			issues[i].Milestone = &counted
		}
	}
}

// withPullRequestsCounts joins every pull request of one repository read.
func withPullRequestsCounts(prs []dashboard.PullRequest, milestones []*dashboard.Milestone) {
	for i := range prs {
		withPullRequestCounts(&prs[i], milestones)
	}
}

// withPullRequestCounts gives a pull request's milestone the issue-only counts
// of the repository's own milestone read beside it. A milestone that read
// doesn't hold leaves the counts out.
func withPullRequestCounts(pr *dashboard.PullRequest, milestones []*dashboard.Milestone) {
	if pr.Milestone == nil {
		return
	}
	for _, m := range milestones {
		if m.Number == pr.Milestone.Number {
			counted := *pr.Milestone
			counted.OpenCount, counted.ClosedCount = &m.OpenCount, &m.ClosedCount
			pr.Milestone = &counted

			return
		}
	}
}

func restPullRequestMilestone(m *ghsdk.Milestone) *dashboard.PullRequestMilestone {
	if m == nil {
		return nil
	}

	return &dashboard.PullRequestMilestone{Number: m.GetNumber(), Title: m.GetTitle()}
}

func restMilestone(m *ghsdk.Milestone) *dashboard.Milestone {
	if m == nil {
		return nil
	}
	var due *time.Time
	if m.DueOn != nil {
		due = &m.DueOn.Time
	}

	return &dashboard.Milestone{
		Number:      m.GetNumber(),
		Title:       m.GetTitle(),
		State:       dashboard.MilestoneState(m.GetState()),
		DueOn:       dashboard.DueDate(due),
		OpenCount:   m.GetOpenIssues(),
		ClosedCount: m.GetClosedIssues(),
		URL:         m.GetHTMLURL(),
	}
}

// repoQueryTemplate is reposQueryTemplate's single-repo counterpart —
// same pull request/issue field shapes, scoped to the one repository a
// webhook delivery already names, for RefreshRepo (dashboard.
// RepoRefresher) rather than a full account-wide Fetch.
const repoQueryTemplate = `
query($owner: String!, $name: String!) {
  rateLimit { cost }
  repository(owner: $owner, name: $name) {
    mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed deleteBranchOnMerge
    defaultBranchRef { name }
    pullRequests(states: OPEN, first: %[1]d, orderBy: {field: CREATED_AT, direction: DESC}) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
%[2]s
      }
    }
    issues(states: OPEN, first: %[1]d, orderBy: {field: CREATED_AT, direction: DESC}) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        number
        title
        url
        author {
          login
          avatarUrl
        }
        labels(first: 20) {
          nodes {
            name
            color
          }
        }
        createdAt
        updatedAt
        subIssuesSummary { total completed }
        milestone {
          number
          title
          state
          dueOn
          url
          openIssueCount
          closedIssueCount
        }
      }
    }
    milestones(first: 100) {
      nodes {
        number
        title
        state
        dueOn
        url
        openIssueCount
        closedIssueCount
        openIssues: issues(states: OPEN, first: 1) { totalCount }
        closedIssues: issues(states: CLOSED, first: 1) { totalCount }
      }
    }
  }
}
`

// issuesPageQuery reads the pages of a repository's open issues that follow
// the first one repoQuery returns (#5424), newest first like the first page.
const issuesPageQuery = `
query($owner: String!, $name: String!, $after: String!) {
  rateLimit { cost }
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: 100, after: $after, orderBy: {field: CREATED_AT, direction: DESC}) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        number
        title
        url
        author {
          login
          avatarUrl
        }
        labels(first: 20) {
          nodes {
            name
            color
          }
        }
        createdAt
        updatedAt
        subIssuesSummary { total completed }
        milestone {
          number
          title
          state
          dueOn
          url
          openIssueCount
          closedIssueCount
        }
      }
    }
  }
}
`

// pullRequestsPageQueryTemplate reads a repository's open pull requests a
// page at a time (#5425): the pages after the first one repoQuery returns,
// or all of them when $after is left out. Newest first, like the first page.
const pullRequestsPageQueryTemplate = `
query($owner: String!, $name: String!, $after: String) {
  rateLimit { cost }
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: %[1]d, after: $after, orderBy: {field: CREATED_AT, direction: DESC}) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
%[2]s
      }
    }
  }
}
`

// pullRequestFields is the selection the single-repo and the batched pull
// request queries both read, so a pull request maps the same however it was
// fetched.
const pullRequestFields = `        number
        title
        milestone {
          number
          title
        }
        url
        isDraft
        author {
          login
          avatarUrl
        }
        mergeStateStatus
        headRefOid
        baseRefName
        baseRef { target { oid } }
        headRefName
        body
        isCrossRepository
        headRef { refUpdateRule { allowsDeletions } }
        additions
        deletions
        changedFiles
        autoMergeRequest {
          mergeMethod
          enabledBy { __typename login }
        }
        viewerCanEnableAutoMerge
        reviewDecision
        reviewRequests(first: 20) {
          totalCount
          nodes {
            requestedReviewer {
              ... on User {
                login
              }
            }
          }
        }
        closingIssuesReferences(first: 10) {
          nodes {
            number
            url
            state
            repository {
              nameWithOwner
            }
          }
        }
        latestReviews(first: 10) {
          nodes {
            state
          }
        }
        comments {
          totalCount
        }
        newestConversation: comments(last: 1) {
          nodes {
            createdAt
          }
        }
        reviewThreads(first: 30) {
          nodes {
            isResolved
            comments {
              totalCount
            }
            newest: comments(last: 1) {
              nodes {
                createdAt
              }
            }
          }
        }
        labels(first: 20) {
          nodes {
            name
            color
          }
        }
        createdAt
        updatedAt
        branchCommits: commits(first: 20) {
          totalCount
          nodes { commit { author { name user { login } } } }
        }
        commits(last: 1) {
          nodes {
            commit {
              id
              oid
              statusCheckRollup {
                state
                contexts(first: 1) {
                  checkRunCountsByState { state count }
                  statusContextCountsByState { state count }
                }
              }
            }
          }
        }`

var repoQuery = fmt.Sprintf(repoQueryTemplate, itemsPerRepo, pullRequestFields)

var pullRequestsPageQuery = fmt.Sprintf(pullRequestsPageQueryTemplate, itemsPerRepo, pullRequestFields)

type repoQueryResponse struct {
	Repository *struct {
		graphqlMergeSettings

		DefaultBranchRef *graphqlBranchRef       `json:"defaultBranchRef"`
		PullRequests     graphqlPullRequestsPage `json:"pullRequests"`
		Issues           graphqlIssuesPage       `json:"issues"`
		Milestones       struct {
			Nodes []graphqlMilestone `json:"nodes"`
		} `json:"milestones"`
	} `json:"repository"`
}

// graphqlIssuesPage is one page of a repository's issues connection, with the
// cursor of the page after it when there is one.
type graphqlPullRequestsPage struct {
	PageInfo struct {
		HasNextPage bool   `json:"hasNextPage"`
		EndCursor   string `json:"endCursor"`
	} `json:"pageInfo"`
	Nodes []graphqlPullRequest `json:"nodes"`
}

type graphqlIssuesPage struct {
	PageInfo struct {
		HasNextPage bool   `json:"hasNextPage"`
		EndCursor   string `json:"endCursor"`
	} `json:"pageInfo"`
	Nodes []graphqlIssue `json:"nodes"`
}

// mapPullRequests maps one repo's pull request nodes and settles what the
// query alone leaves ambiguous (behind, required checks that never reported).
func (c *Client) mapPullRequests(ctx context.Context, owner, name, fullName string, merge mergeFacts, nodes []graphqlPullRequest) []dashboard.PullRequest {
	entries := make([]repoPullRequest, len(nodes))
	for i, p := range nodes {
		entries[i] = repoPullRequest{owner: owner, name: name, fullName: fullName, node: p, merge: merge}
	}

	return c.mapPullRequestsAcross(ctx, entries)
}

// repoPullRequest is a pull request node with the repo it came from.
type repoPullRequest struct {
	owner, name, fullName string
	node                  graphqlPullRequest
	merge                 mergeFacts
}

// mapPullRequestsAcross is mapPullRequests for nodes of several repos. The
// secondary lookups run once for all of them, so a batched query stays a
// handful of requests however many repos it spans.
func (c *Client) mapPullRequestsAcross(ctx context.Context, entries []repoPullRequest) []dashboard.PullRequest {
	prs := make([]dashboard.PullRequest, 0, len(entries))
	var behindChecks []behindCheck
	var unreported []missingRequiredCheck
	nodes := make([]graphqlPullRequest, len(entries))
	for i, e := range entries {
		nodes[i] = e.node
	}
	c.settleHeadChecks(ctx, nodes)
	for _, e := range entries {
		p := e.node
		c.notePullRequestStatuses(e.fullName, p)
		prs = append(prs, mapPullRequest(e.fullName, p))
		prs[len(prs)-1].AutoMergeByAutomation = c.armedByAutomation(p.AutoMergeRequest)
		c.annotateMergeFacts(ctx, &prs[len(prs)-1], e.owner, e.name, e.merge, p)
		unreported = appendUnreported(unreported, prs, e.owner, e.name, p)
		if ambiguousMergeState(p.MergeStateStatus) {
			behindChecks = append(behindChecks, behindCheck{
				prIndex: len(prs) - 1,
				owner:   e.owner,
				name:    e.name,
				number:  p.Number,
				headOid: p.HeadRefOid,
			})
		}
	}
	c.resolveAmbiguousBehind(ctx, prs, behindChecks)
	c.settleUnreportedRequiredChecks(ctx, prs, unreported)
	c.annotateUpToDateRule(ctx, prs)

	return prs
}

// errCursorStuck is a page of issues that hands back the cursor it was asked
// for. Asking again would loop for ever.
var errCursorStuck = errors.New("github: graphql: issues did not advance")

// FetchRepo implements dashboard.RepoRefresher: the single-repo
// counterpart to Fetch's account-wide GraphQL query, for a webhook
// delivery that already knows exactly which repo changed.
func (c *Client) FetchRepo(ctx context.Context, owner, name, fullName string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	startedAt := time.Now().UTC()
	var resp repoQueryResponse
	if err := c.graphqlDo(ctx, repoQuery, map[string]any{"owner": owner, "name": name}, &resp); err != nil {
		return nil, nil, err
	}
	if resp.Repository == nil {
		return nil, nil, fmt.Errorf("github: graphql: repository %s not found: %w", fullName, errRepositoryNotFound)
	}

	pulls, err := c.allPullRequests(ctx, owner, name, fullName, resp.Repository.PullRequests)
	if err != nil {
		return nil, nil, err
	}
	prs := c.mapPullRequests(ctx, owner, name, fullName, mergeFactsOf(resp.Repository.graphqlMergeSettings, resp.Repository.DefaultBranchRef), pulls)
	withPullRequestsCounts(prs, mapMilestones(resp.Repository.Milestones.Nodes))
	issues := make([]dashboard.Issue, 0, len(resp.Repository.Issues.Nodes))
	for _, i := range resp.Repository.Issues.Nodes {
		issues = append(issues, mapIssue(fullName, i))
	}
	// A repository with more open issues than one page holds: read the rest
	// instead of dropping the older ones (#5424).
	page := resp.Repository.Issues.PageInfo
	for page.HasNextPage && page.EndCursor != "" {
		var next repoQueryResponse
		vars := map[string]any{"owner": owner, "name": name, "after": page.EndCursor}
		if err := c.graphqlDo(ctx, issuesPageQuery, vars, &next); err != nil {
			return nil, nil, err
		}
		if next.Repository == nil {
			return nil, nil, fmt.Errorf("github: graphql: repository %s not found: %w", fullName, errRepositoryNotFound)
		}
		for _, i := range next.Repository.Issues.Nodes {
			issues = append(issues, mapIssue(fullName, i))
		}
		// A cursor that comes back unchanged would ask for the same page for
		// ever: fail the read, so the repository keeps its last good list.
		if next.Repository.Issues.PageInfo.EndCursor == page.EndCursor {
			return nil, nil, fmt.Errorf("%w: %s past cursor %q", errCursorStuck, fullName, page.EndCursor)
		}
		page = next.Repository.Issues.PageInfo
	}
	withIssueCounts(issues, mapMilestones(resp.Repository.Milestones.Nodes))
	if c.issueState.refreshed(startedAt, fullName, issues) {
		// The board drops a read a later poll overtook, so the next poll has
		// to fetch this repository although the probe saw nothing move.
		c.stamps.forget(fullName)
	}

	return prs, issues, nil
}

// allPullRequests is a first page of a repository's open pull requests plus
// every page after it: a repository with more than one page's worth must not
// drop the older ones (#5425).
func (c *Client) allPullRequests(ctx context.Context, owner, name, fullName string, first graphqlPullRequestsPage) ([]graphqlPullRequest, error) {
	if !first.PageInfo.HasNextPage || first.PageInfo.EndCursor == "" {
		return first.Nodes, nil
	}
	rest, err := c.readPullRequestPages(ctx, owner, name, fullName, first.PageInfo.EndCursor)
	if err != nil {
		return nil, err
	}

	return append(first.Nodes, rest...), nil
}

// readPullRequestPages reads a repository's open pull requests from the page
// after the cursor `after` (every page when it is empty), following the
// cursors until GitHub says there are no more (#5425).
func (c *Client) readPullRequestPages(ctx context.Context, owner, name, fullName, after string) ([]graphqlPullRequest, error) {
	var pulls []graphqlPullRequest
	for {
		vars := map[string]any{"owner": owner, "name": name}
		if after != "" {
			vars["after"] = after
		}
		var page repoQueryResponse
		if err := c.graphqlDo(ctx, pullRequestsPageQuery, vars, &page); err != nil {
			return nil, err
		}
		if page.Repository == nil {
			return nil, fmt.Errorf("github: graphql: repository %s not found: %w", fullName, errRepositoryNotFound)
		}
		pulls = append(pulls, page.Repository.PullRequests.Nodes...)
		info := page.Repository.PullRequests.PageInfo
		if !info.HasNextPage || info.EndCursor == "" {
			return pulls, nil
		}
		// A cursor that comes back unchanged would ask for the same page for
		// ever: fail the read, so the repository keeps its last good list.
		if info.EndCursor == after {
			return nil, fmt.Errorf("%w: %s pull requests past cursor %q", errCursorStuck, fullName, after)
		}
		after = info.EndCursor
	}
}

// ==== REST fallback (username only, no token) ====
//
// GitHub's GraphQL API allows no anonymous access at all, so the
// public-repos mode keeps using REST. It stays sequential rather than
// concurrent, unlike the old GenericSource-driven fetch: unauthenticated
// requests are IP-limited to 60/hour, a budget concurrency would only
// burn through faster.

// restErrorReason is the text after the colon: GitHub's own message, or the
// response status when there is none. A gateway error from GitHub's edge has
// an HTML or empty body.
func restErrorReason(errResp *ghsdk.ErrorResponse) string {
	if errResp.Message == "" && errResp.Response != nil {
		return errResp.Response.Status
	}

	return errResp.Message
}

// restError turns a failed go-github REST call into the reason a person
// reading the dashboard's forge-health error actually needs — go-github's
// typed RateLimitError/AbuseRateLimitError already carry the same
// legal-boilerplate body GitHub's REST API returns, so this shortens it
// the same way rateLimitShortMessage does for the GraphQL path, just
// against a typed error instead of raw response headers.
// restError classifies err into the same small ForgeErrorKind set every
// other failure path in this client uses, and — as a side effect —
// records whatever REST rate-limit budget the failure itself reported
// (#361): a rate-limit-driven failure is exactly the case where that
// number matters most, and it's often the only response this client
// happens to see once the budget is genuinely exhausted. It's also the
// one choke point every REST call site's failure path already returns
// through, which makes it the natural place to persist that call's own
// request_log entry (#482) rather than repeating the same call at every
// site.
func (c *Client) restError(ctx context.Context, method, path string, resp *ghsdk.Response, err error) error {
	if rateLimitErr, ok := errors.AsType[*ghsdk.RateLimitError](err); ok {
		c.recordRESTRate(rateLimitErr.Rate)
		c.recordRequest(ctx, method, path, statusCodeOf(rateLimitErr.Response), string(dashboard.ForgeErrorRateLimited), rateLimitOf(rateLimitErr.Rate))

		return &apiError{
			msg:       fmt.Sprintf("github: %s %s: rate limit exceeded", method, path),
			kind:      dashboard.ForgeErrorRateLimited,
			rateLimit: rateLimitOf(rateLimitErr.Rate),
		}
	}
	if abuseErr, ok := errors.AsType[*ghsdk.AbuseRateLimitError](err); ok {
		var rl *dashboard.RateLimit
		if abuseErr.Response != nil {
			if fromHeaders := rateLimitFromHeaders(abuseErr.Response.Header); fromHeaders != nil {
				rl = fromHeaders
				c.recordRESTHeaders(abuseErr.Response.Header, rl)
			}
		}
		c.recordRequest(ctx, method, path, statusCodeOf(abuseErr.Response), string(dashboard.ForgeErrorRateLimited), rl)

		return &apiError{
			msg:       fmt.Sprintf("github: %s %s: rate limited", method, path),
			kind:      dashboard.ForgeErrorRateLimited,
			rateLimit: rl,
		}
	}
	if errResp, ok := errors.AsType[*ghsdk.ErrorResponse](err); ok {
		kind := dashboard.ForgeErrorUnknown
		var rl *dashboard.RateLimit
		if errResp.Response != nil {
			kind = forgeErrorKindFromStatus(errResp.Response.StatusCode)
			if fromHeaders := rateLimitFromHeaders(errResp.Response.Header); fromHeaders != nil {
				rl = fromHeaders
				c.recordRESTHeaders(errResp.Response.Header, rl)
			}
		}
		c.recordRequest(ctx, method, path, statusCodeOf(errResp.Response), string(kind), rl)

		status, requestID := forgeFailure(errResp.Response)

		return &apiError{
			msg:       fmt.Sprintf("github: %s %s: %s", method, path, restErrorReason(errResp)),
			kind:      kind,
			rateLimit: rl,
			status:    status,
			requestID: requestID,
		}
	}

	if repliedInFull(resp, err) {
		return c.unreadableReply(ctx, method, path, resp, err)
	}
	failure := noResponse(fmt.Sprintf("github: %s %s", method, path), err)
	c.recordRequest(ctx, method, path, 0, string(failure.kind), nil)

	return failure
}

// repliedInFull reports a success reply that arrived whole, so what failed is
// reading it. One cut off, timed out or given up on mid-body did not arrive.
// A 202 is the SDK's own AcceptedError, not a reply it could not read.
func repliedInFull(resp *ghsdk.Response, err error) bool {
	if resp == nil || resp.Response == nil || resp.StatusCode/100 != 2 {
		return false
	}
	if _, accepted := errors.AsType[*ghsdk.AcceptedError](err); accepted {
		return false
	}

	// FaultOf reads an unexpected EOF as a reset, which a whole reply with
	// truncated JSON is not.
	return forgereply.Truncated(resp.Response, err) ||
		dashboard.FaultOf(err) == "" && !errors.Is(err, context.Canceled)
}

// warnUnreadable is for a GET that falls back without handing its error to
// restError, which warns about the rest.
func warnUnreadable(ctx context.Context, path string, resp *ghsdk.Response, err error) {
	if resp != nil {
		forgereply.Warn(ctx, dashboard.ForgeGitHub, http.MethodGet, path, resp.Response, err)
	}
}

// unreadableReply is the error of a reply that arrived but could not be read,
// such as a page that is not JSON. The message deliberately does not take the
// "github: METHOD path: " shape ForgeMessage strips: the decoder's text is not
// the forge speaking, so it must not be shown to a person as its reason.
func (c *Client) unreadableReply(ctx context.Context, method, path string, resp *ghsdk.Response, err error) *apiError {
	forgereply.Warn(ctx, dashboard.ForgeGitHub, method, path, resp.Response, err)
	rl := rateLimitFromHeaders(resp.Header)
	if rl != nil {
		c.recordRESTHeaders(resp.Header, rl)
	}
	c.recordRequest(ctx, method, path, resp.StatusCode, string(dashboard.ForgeErrorUnknown), rl)
	_, requestID := forgeFailure(resp.Response)

	return &apiError{
		unreadable: true,
		msg:        fmt.Sprintf("github: unreadable reply to %s %s: %s", method, path, err),
		kind:       dashboard.ForgeErrorUnknown,
		rateLimit:  rl,
		requestID:  requestID,
	}
}

// noResponse is the error of a request that got no response. Its fault is read
// from err here, before the message flattens it to text (#4977).
//
// A request that was never sent because the token could not be had keeps the
// kind the token's source gave it, so a refused sign-in is not read as the
// forge being unreachable (#7192).
func noResponse(request string, err error) *apiError {
	failure := &apiError{
		msg:   fmt.Sprintf("%s: %s", request, err),
		kind:  dashboard.ForgeErrorUnreachable,
		fault: dashboard.FaultOf(err),
	}
	if clientErr, ok := errors.AsType[*dashboard.ClientError](err); ok {
		failure.kind, failure.tokenNotRenewed = clientErr.Kind, clientErr.TokenNotRenewed
	}

	return failure
}

// statusCodeOf returns resp's own status code, or 0 for a nil resp — a
// request that never got a response at all (a timeout, a connection
// refused) has no status code to report.
// forgeFailure reads what a failing response says about GitHub's own side: its
// status when that is a 5xx (zero otherwise, so a 4xx is never mistaken for
// the forge failing) and the request id GitHub sent, for any status, so a
// report can be traced.
func forgeFailure(resp *http.Response) (int, string) {
	if resp == nil {
		return 0, ""
	}
	status := 0
	if resp.StatusCode >= http.StatusInternalServerError && resp.StatusCode < 600 {
		status = resp.StatusCode
	}

	return status, resp.Header.Get("X-GitHub-Request-Id")
}

func statusCodeOf(resp *http.Response) int {
	if resp == nil {
		return 0
	}

	return resp.StatusCode
}

// rateLimitOf converts a go-github Rate into a *dashboard.RateLimit, or
// nil for a zero Rate — go-github leaves it at its zero value when a
// response genuinely carried no rate-limit headers at all.
func rateLimitOf(rate ghsdk.Rate) *dashboard.RateLimit {
	if rate.Limit == 0 {
		return nil
	}

	return &dashboard.RateLimit{Limit: rate.Limit, Remaining: rate.Remaining, ResetsAt: rate.Reset.Time}
}

func (c *Client) fetchPublicViaREST(ctx context.Context) dashboard.Result {
	repos, err := c.listPublicRepos(ctx)
	if err != nil {
		slog.Warn("forge unreachable", "forge", dashboard.ForgeGitHub, "error", err)
		health := dashboard.ForgeHealth{
			Forge: dashboard.ForgeGitHub, Reachable: false,
			Error: err.Error(), ErrorKind: dashboard.ForgeErrorUnknown,
		}
		if apiErr, ok := errors.AsType[*apiError](err); ok {
			health.ErrorKind = apiErr.kind
			upstreamHealth(&health, apiErr)
		}
		mapHealthError(&health)
		health.RateLimitREST = c.lastRESTRate.Load()

		return dashboard.Result{Health: health}.FailedBy(dashboard.FailedRequestListing, asClientError(err))
	}

	result := dashboard.Result{Health: dashboard.ForgeHealth{
		Forge:         dashboard.ForgeGitHub,
		Reachable:     true,
		RateLimitREST: c.lastRESTRate.Load(),
		RepoCount:     len(repos),
	}}
	for _, repo := range repos {
		owner, name, fullName := repo.GetOwner().GetLogin(), repo.GetName(), repo.GetFullName()
		// CanManageWebhooks stays false: an unauthenticated, username-only
		// listing has no credential to manage anything with.
		result.Repos = append(result.Repos, dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: fullName, URL: repo.GetHTMLURL(), Visibility: normaliseVisibility(repo.GetVisibility()), Stars: repo.GetStargazersCount(), Forks: repo.GetForksCount()})
		// A failed list is not an empty one: naming the repo lets the
		// aggregator keep its earlier rows and mark it stale (#1194).
		failed := dashboard.FailedRepo{FullName: fullName}
		prs, err := c.listOpenPullRequestsREST(ctx, owner, name, fullName)
		if err != nil {
			slog.Warn("list pull requests failed", "forge", dashboard.ForgeGitHub, "repo", fullName, "error", err)
			failed.PullRequests = true
		}
		issues, err := c.listOpenIssuesREST(ctx, owner, name, fullName)
		if err != nil {
			slog.Warn("list issues failed", "forge", dashboard.ForgeGitHub, "repo", fullName, "error", err)
			failed.Issues = true
		}
		if failed.PullRequests || failed.Issues {
			result.FailedRepos = append(result.FailedRepos, failed)
		}
		result.PullRequests = append(result.PullRequests, prs...)
		result.Issues = append(result.Issues, issues...)
	}

	return result
}

// listPublicRepos returns every public repository username owns, with no
// authentication at all — the same list anyone gets landing on
// github.com/username?tab=repositories.
func (c *Client) listPublicRepos(ctx context.Context) ([]*ghsdk.Repository, error) {
	var repos []*ghsdk.Repository
	path := fmt.Sprintf("/users/%s/repos", c.username)
	opts := &ghsdk.RepositoryListByUserOptions{Type: "owner", PerPage: perPage}

	for {
		slog.Debug("github request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.restClient.Repositories.ListByUser(ctx, c.username, opts)
		if err != nil {
			return nil, c.restError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
		for _, r := range batch {
			if r.GetArchived() || r.GetFork() {
				continue
			}
			repos = append(repos, r)
		}
		if resp.NextPage == 0 {
			break
		}
		opts.Page = resp.NextPage
	}

	return repos, nil
}

func restLabelsToDashboard(labels []*ghsdk.Label) []dashboard.Label {
	out := make([]dashboard.Label, 0, len(labels))
	for _, l := range labels {
		out = append(out, dashboard.Label{Name: l.GetName(), Color: l.GetColor()})
	}

	return out
}

// listOpenPullRequestsREST returns every open pull request against repo,
// with CI resolved via the same check-runs/combined-status fallback the
// GraphQL path gets for free from statusCheckRollup.
func (c *Client) listOpenPullRequestsREST(ctx context.Context, owner, name, repo string) ([]dashboard.PullRequest, error) {
	var prs []dashboard.PullRequest
	path := fmt.Sprintf("/repos/%s/%s/pulls", owner, name)
	opts := &ghsdk.PullRequestListOptions{State: "open", PerPage: perPage}

	for {
		slog.Debug("github request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.restClient.PullRequests.List(ctx, owner, name, opts)
		if err != nil {
			return nil, c.restError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
		for _, p := range batch {
			ci, err := c.ciStatusREST(ctx, owner, name, p.GetHead().GetSHA())
			if err != nil {
				ci = dashboard.CINone
			}
			prs = append(prs, dashboard.PullRequest{
				Forge:                   dashboard.ForgeGitHub,
				Repo:                    repo,
				Number:                  p.GetNumber(),
				Title:                   p.GetTitle(),
				Milestone:               restPullRequestMilestone(p.Milestone),
				URL:                     p.GetHTMLURL(),
				MentionsIssues:          mentionsIn(p.GetTitle(), p.GetBody(), p.GetHTMLURL(), p.GetNumber(), repo),
				RefsIssues:              refsIn(p.GetTitle(), p.GetBody(), p.GetHTMLURL(), p.GetNumber(), repo),
				Author:                  p.GetUser().GetLogin(),
				AuthorAvatarURL:         p.GetUser().GetAvatarURL(),
				Draft:                   p.GetDraft(),
				Labels:                  restLabelsToDashboard(p.Labels),
				CreatedAt:               p.GetCreatedAt().Time,
				UpdatedAt:               p.GetUpdatedAt().Time,
				CI:                      ci,
				HeadSHA:                 p.GetHead().GetSHA(),
				BaseBranch:              p.GetBase().GetRef(),
				HeadBranch:              p.GetHead().GetRef(),
				RenovateRebaseRequested: dashboard.RebaseCheckboxOf(p.GetBody()) == dashboard.RebaseCheckboxTicked,
				CrossRepository:         p.GetHead().GetRepo().GetFullName() != p.GetBase().GetRepo().GetFullName(),
				RequestedReviewerLogins: restRequestedReviewerLogins(p.RequestedReviewers),
				// Mergeable/MergeableState aren't populated by this List
				// call at all (go-github's own doc comment on
				// PullRequest) — resolving them would mean a per-PR Get,
				// on top of the per-PR CI call this path already makes,
				// against the unauthenticated 60-requests/hour budget
				// this whole path exists because of. Left MergeUnknown
				// rather than paying that cost; see design.md's Open
				// Questions in openspec/changes/archive/*/
				// show-pr-merge-status. AutoMerge, unlike Mergeable, *is*
				// already on this response for free.
				MergeStatus: dashboard.MergeUnknown,
				// Empty stays false (the default), the same restraint
				// Mergeable's own comment above already applies: this List
				// call doesn't return additions/deletions/changed_files
				// either, and resolving them here would cost a per-PR Get
				// this unauthenticated path exists to avoid.
				AutoMergeEnabled:      new(p.GetAutoMerge() != nil),
				AutoMergeHeldBy:       heldByForge(p.GetAutoMerge() != nil),
				AutoMergeByAutomation: c.armedByAutomationREST(p.GetAutoMerge()),
			})
		}
		if resp.NextPage == 0 {
			break
		}
		opts.Page = resp.NextPage
	}

	return prs, nil
}

// listOpenIssuesREST returns every open issue against repo — pull
// requests excluded, even though GitHub's REST issues endpoint returns
// both: an entry with a non-nil PullRequestLinks is a pull request
// wearing an issue number, not a real issue.
func (c *Client) listOpenIssuesREST(ctx context.Context, owner, name, repo string) ([]dashboard.Issue, error) {
	var issues []dashboard.Issue
	path := fmt.Sprintf("/repos/%s/%s/issues", owner, name)
	opts := &ghsdk.IssueListByRepoOptions{State: "open", ListOptions: ghsdk.ListOptions{PerPage: perPage}}

	for {
		slog.Debug("github request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.listIssuesPageREST(ctx, path, opts)
		if err != nil {
			// 410 is GitHub's answer for a repo with issues switched off: an
			// empty list, not a failure worth keeping stale rows for.
			if errResp, ok := errors.AsType[*ghsdk.ErrorResponse](err); ok && statusCodeOf(errResp.Response) == http.StatusGone {
				c.recordRESTSuccess(ctx, http.MethodGet, path, &ghsdk.Response{Response: errResp.Response})

				return nil, nil
			}

			return nil, c.restError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
		for _, i := range batch {
			if i.PullRequestLinks != nil {
				continue
			}
			issues = append(issues, dashboard.Issue{
				Forge:           dashboard.ForgeGitHub,
				Repo:            repo,
				Number:          i.GetNumber(),
				Title:           i.GetTitle(),
				URL:             i.GetHTMLURL(),
				Author:          i.GetUser().GetLogin(),
				AuthorAvatarURL: i.GetUser().GetAvatarURL(),
				Labels:          restLabelsToDashboard(i.Labels),
				CreatedAt:       i.GetCreatedAt().Time,
				UpdatedAt:       i.GetUpdatedAt().Time,
				Milestone:       restMilestone(i.Milestone),
				SubIssues:       i.SubIssues.progress(),
			})
		}
		if resp.NextPage == 0 {
			break
		}
		opts.ListOptions.Page = resp.NextPage
	}
	c.restIssueCounts(ctx, owner, name, issues)

	return issues, nil
}

// restIssue is go-github's issue plus the sub-issue counts it doesn't decode.
type restIssue struct {
	ghsdk.Issue
	SubIssues subIssuesSummary `json:"sub_issues_summary"`
}

// listIssuesPageREST is Issues.ListByRepo, decoded into restIssue.
func (c *Client) listIssuesPageREST(ctx context.Context, path string, opts *ghsdk.IssueListByRepoOptions) ([]*restIssue, *ghsdk.Response, error) {
	query := url.Values{"state": {opts.State}, "per_page": {strconv.Itoa(opts.ListOptions.PerPage)}}
	if opts.ListOptions.Page > 0 {
		query.Set("page", strconv.Itoa(opts.ListOptions.Page))
	}
	req, err := c.restClient.NewRequest(http.MethodGet, strings.TrimPrefix(path, "/")+"?"+query.Encode(), nil)
	if err != nil {
		return nil, nil, fmt.Errorf("build the issues request: %w", err)
	}
	var batch []*restIssue
	resp, err := c.restClient.Do(ctx, req, &batch)
	if err != nil {
		// The caller reads the status out of go-github's error, so it stays
		// reachable through the wrap.
		err = fmt.Errorf("list issues: %w", err)
	}

	return batch, resp, err
}

// restIssueCounts gives each milestone the counts of issues only: REST's own
// include pull requests. The open ones are in the listing already; the closed
// ones are a search per milestone. When a search fails the milestone keeps
// REST's closed count, pull requests included, until the next read.
func (c *Client) restIssueCounts(ctx context.Context, owner, name string, issues []dashboard.Issue) {
	open := map[int]int{}
	for _, i := range issues {
		if i.Milestone != nil {
			open[i.Milestone.Number]++
		}
	}
	closed := map[int]int{}
	for idx := range issues {
		m := issues[idx].Milestone
		if m == nil {
			continue
		}
		total, seen := closed[m.Number]
		if !seen {
			var ok bool
			total, ok = c.restClosedIssues(ctx, owner, name, m)
			if !ok {
				total = m.ClosedCount
			}
			closed[m.Number] = total
		}
		counted := *m
		counted.OpenCount, counted.ClosedCount = open[m.Number], total
		issues[idx].Milestone = &counted
	}
}

// closedIssueCount is a milestone's closed issues as a search counted them,
// and the closed count REST gave then, pull requests included.
type closedIssueCount struct {
	raw    int
	issues int
}

// searchName is what a login or repository name can be on GitHub. Anything
// else would bend the search query it is written into, so it isn't searched.
var searchName = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)

// searchQuoted is title as the quoted value of a search qualifier: the
// backslash first, so the one the quote adds isn't doubled.
func searchQuoted(title string) string {
	return strings.ReplaceAll(strings.ReplaceAll(title, `\`, `\\`), `"`, `\"`)
}

// restClosedIssues counts a milestone's closed issues with a search, or keeps
// the count of the last one while REST's own closed count for the milestone
// (m.ClosedCount, pull requests included) hasn't moved.
func (c *Client) restClosedIssues(ctx context.Context, owner, name string, m *dashboard.Milestone) (int, bool) {
	if !searchName.MatchString(owner) || !searchName.MatchString(name) {
		return 0, false
	}
	key := fmt.Sprintf("%s/%s#%d", owner, name, m.Number)
	if kept, ok := c.restClosed.Load(key); ok && kept.(closedIssueCount).raw == m.ClosedCount {
		return kept.(closedIssueCount).issues, true
	}
	const path = "/search/issues"
	query := fmt.Sprintf(`repo:%s/%s milestone:"%s" is:issue is:closed`, owner, name, searchQuoted(m.Title))
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	result, resp, err := c.restClient.Search.Issues(ctx, query, &ghsdk.SearchOptions{PerPage: 1})
	if err != nil {
		slog.Warn("github milestone closed issue count failed", "forge", dashboard.ForgeGitHub, "repo", owner+"/"+name, "error", err)

		return 0, false
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
	c.restClosed.Store(key, closedIssueCount{raw: m.ClosedCount, issues: result.GetTotal()})

	return result.GetTotal(), true
}

// ciStatusREST resolves the combined CI result for sha. GitHub Actions
// reports through the check-runs API; anything still using the older
// commit-status API (a third-party CI) only shows up on the combined-status
// endpoint. Both count, as in the checks list. A failed check run settles the
// result, so the statuses aren't requested then.
func (c *Client) ciStatusREST(ctx context.Context, owner, name, sha string) (dashboard.CIStatus, error) {
	if sha == "" {
		return dashboard.CINone, nil
	}

	runs, err := c.allCheckRuns(ctx, owner, name, sha)

	return c.ciStatusOfRuns(ctx, owner, name, sha, runs, err)
}

// ciStatusOfRuns is ciStatusREST once the check runs of sha are read: runs and
// the error allCheckRuns answered with.
func (c *Client) ciStatusOfRuns(ctx context.Context, owner, name, sha string, runs []*ghsdk.CheckRun, err error) (dashboard.CIStatus, error) {
	if err != nil {
		return partialRunsStatus(runs, err)
	}
	var fromRuns dashboard.CIStatus
	if len(runs) > 0 {
		fromRuns = statusFromCheckRuns(c.withoutReplacedRuns(ctx, owner, name, sha, runs))
		if fromRuns == dashboard.CIFailure {
			return fromRuns, nil
		}
	}

	statusPath := fmt.Sprintf("/repos/%s/%s/commits/%s/status", owner, name, sha)
	slog.Debug("github request", "method", http.MethodGet, "url", statusPath)
	combined, statusResp, err := c.restClient.Repositories.GetCombinedStatus(ctx, owner, name, sha, nil)
	if err != nil {
		refused := c.restError(ctx, http.MethodGet, statusPath, statusResp, err)
		// Runs that haven't passed still describe the row. Passing ones
		// alone don't prove the commit passed.
		if len(runs) > 0 && fromRuns != dashboard.CISuccess {
			return fromRuns, nil
		}

		return dashboard.CINone, refused
	}
	c.recordRESTSuccess(ctx, http.MethodGet, statusPath, statusResp)
	fromStatuses := statusFromCombinedState(combined.GetState())
	if len(runs) == 0 {
		// GitHub calls a commit with no statuses "pending": no CI at all.
		if combined.GetTotalCount() == 0 {
			return dashboard.CINone, nil
		}

		return fromStatuses, nil
	}
	// GitHub calls a commit with no statuses "pending".
	if combined.GetTotalCount() > 0 && (fromStatuses == dashboard.CIFailure || fromStatuses == dashboard.CIPending) {
		return fromStatuses, nil
	}

	return fromRuns, nil
}

// partialRunsStatus is the row when only part of the check runs could be read.
// A failure already read settles it. Anything else is unknown, never Passed
// from part of the list.
func partialRunsStatus(runs []*ghsdk.CheckRun, err error) (dashboard.CIStatus, error) {
	if statusFromCheckRuns(runs) == dashboard.CIFailure {
		return dashboard.CIFailure, nil
	}

	return dashboard.CINone, err
}

// maxCheckRunPages bounds allCheckRuns: 50 pages is 5000 runs, far past what a
// commit carries.
const maxCheckRunPages = 50

// errCheckRunsStuck is a read of check runs that never reached a last page: the
// Link header named a next page that isn't further on, or there were too many.
var errCheckRunsStuck = errors.New("github: check runs did not advance to a last page")

// allCheckRuns is every check run of sha. GitHub caps a page at 100, so a
// commit with more takes one more request for each further 100 (#5415). When a
// later page can't be read, it returns the runs read so far beside the error:
// the caller may use what a failure among them already settles, but never
// treat them as the whole list.
func (c *Client) allCheckRuns(ctx context.Context, owner, name, sha string) ([]*ghsdk.CheckRun, error) {
	path := fmt.Sprintf("/repos/%s/%s/commits/%s/check-runs", owner, name, sha)
	var all []*ghsdk.CheckRun
	opts := &ghsdk.ListCheckRunsOptions{}
	opts.PerPage = perPage
	for page := 1; ; page++ {
		slog.Debug("github request", "method", http.MethodGet, "url", path, "page", opts.Page)
		runs, resp, err := c.restClient.Checks.ListCheckRunsForRef(ctx, owner, name, sha, opts)
		if err != nil {
			return all, c.restError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
		all = append(all, runs.CheckRuns...)
		if resp.NextPage == 0 {
			return all, nil
		}
		if resp.NextPage <= page || page >= maxCheckRunPages {
			return all, errCheckRunsStuck
		}
		opts.Page = resp.NextPage
	}
}

func statusFromCheckRuns(runs []*ghsdk.CheckRun) dashboard.CIStatus {
	// Same rule as settleFailedRollup (#722): a real failure wins even
	// while others run; a cancelled run alone is only pending-stale when
	// something is still queued or running.
	var cancelled, running, unknown bool
	for _, r := range runs {
		if r.GetStatus() != "completed" {
			running = true

			continue
		}
		switch r.GetConclusion() {
		case "success", "neutral", "skipped":
			// counts as passing
		case "cancelled":
			cancelled = true
		case "failure", "timed_out", "stale", "startup_failure", "action_required":
			return dashboard.CIFailure
		default:
			// A word nobody can grade is not a failure (#4055): the pill and
			// the dialog say unknown, and the pull request stays pending.
			unknown = true
		}
	}
	if running || unknown {
		return dashboard.CIPending
	}
	if cancelled {
		return dashboard.CICancelled
	}

	return dashboard.CISuccess
}

// ListChecks implements dashboard.PullRequestChecker: lists every
// individual check run against owner/name#number's head commit — the
// per-job detail ciStatusREST folds into one CIStatus and discards.
// Always goes over REST regardless of whether Fetch itself used GraphQL
// or REST for this account: this is a separate, on-demand call the
// eager refresh never makes, and go-github's REST client already
// carries whatever credential this Client was built with.
func (c *Client) ListChecks(ctx context.Context, owner, name string, number int) ([]dashboard.Check, error) {
	prPath := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("github request", "method", http.MethodGet, "url", prPath)
	pr, prResp, err := c.restClient.PullRequests.Get(ctx, owner, name, number)
	if err != nil {
		return nil, asClientError(c.restError(ctx, http.MethodGet, prPath, prResp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, prPath, prResp)
	sha := pr.GetHead().GetSHA()
	if sha == "" {
		return nil, nil
	}
	checks, err := c.listChecksForSHA(ctx, owner, name, sha)
	if err != nil {
		return nil, err
	}
	// The row doesn't count a cancelled job a later run replaced, so the list
	// doesn't hold it either (#5116).
	checks = dashboard.WithoutReplacedCancelled(checks)
	// The head's workflow runs are read first so that a pull request with
	// nothing but held or unstarted workflows (no check run reported) still asks
	// which checks are required.
	runs := c.headWorkflowRuns(ctx, owner, name, sha, false)
	held := slices.Clone(runs.checks)
	failed := slices.Clone(runs.failed)
	// Asked even when nothing reported at all: a just-opened pull request
	// still waits for its required checks, as the row says (#5160).
	missing := c.markRequired(ctx, owner, name, pr.GetBase().GetRef(), checks)
	// Appended after markRequired on purpose: a held run is named after its
	// workflow, which protection never lists (it lists job names), so marking
	// it would file it under Advisory when it is what blocks the merge. It is
	// required when a required check never reported, since the held run is why
	// (#1946), and unknown otherwise. A workflow that failed to start is the
	// same: its jobs never existed, so the required check it provides never
	// reported (#3305).
	if len(missing) > 0 {
		for i := range held {
			held[i].Required = new(true)
		}
		for i := range failed {
			failed[i].Required = new(true)
		}
	}
	checks = append(checks, held...)
	checks = append(checks, failed...)
	for _, n := range missing {
		checks = append(checks, dashboard.Check{Name: n, State: dashboard.CheckQueued, Required: new(true), NotReported: true})
	}
	c.nameWorkflows(ctx, owner, name, checks)

	return checks, nil
}

// branchCheckCommits is how many of the default branch's newest commits
// ListDefaultBranchChecks looks through for one a check ran on, the same
// depth the Main branches row looks to (#1265).
const branchCheckCommits = 10

// ListDefaultBranchChecks implements dashboard.DefaultBranchChecker: every check
// run of the newest commit on owner/name's default branch that has any, which
// is the commit the Main branches row reports. A release bot's "[skip ci]"
// commit has none, so the commit before it answers. Over REST, on demand, like
// ListChecks. Branch protection is not read: "required" is a pull request's
// base-branch notion, so the field stays unknown.
func (c *Client) ListDefaultBranchChecks(ctx context.Context, owner, name string) ([]dashboard.Check, error) {
	_, checks, err := c.defaultBranchChecks(ctx, owner, name)
	c.nameWorkflows(ctx, owner, name, checks)

	return checks, err
}

// recentCommits lists the default branch's newest branchCheckCommits commits.
// A repository with no commit yet answers 409: none, not a failure.
func (c *Client) recentCommits(ctx context.Context, owner, name string) ([]*ghsdk.RepositoryCommit, error) {
	commitsPath := fmt.Sprintf("/repos/%s/%s/commits", owner, name)
	slog.Debug("github request", "method", http.MethodGet, "url", commitsPath)
	opts := &ghsdk.CommitsListOptions{}
	opts.PerPage = branchCheckCommits
	commits, resp, err := c.restClient.Repositories.ListCommits(ctx, owner, name, opts)
	if err != nil {
		// A repository with no commit yet answers 409: no pipeline, not a failure.
		if errResp, ok := errors.AsType[*ghsdk.ErrorResponse](err); ok && errResp.Response != nil && errResp.Response.StatusCode == http.StatusConflict {
			return nil, nil
		}

		return nil, asClientError(c.restError(ctx, http.MethodGet, commitsPath, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, commitsPath, resp)

	return commits, nil
}

// defaultBranchChecks is the one choice of commit behind both the dialog's job
// list and its rerun, so the commit that is rerun is the commit that is shown.
// It returns that commit's SHA with its checks; both are empty when no commit
// in the newest few has one.
func (c *Client) defaultBranchChecks(ctx context.Context, owner, name string) (string, []dashboard.Check, error) {
	commits, err := c.recentCommits(ctx, owner, name)
	if err != nil {
		return "", nil, err
	}
	// Which of the older commits have a check rollup, once the newest has
	// none. A commit it lists without one is skipped. One it doesn't list (a
	// commit landed between the two reads) or all of them when the read
	// failed (nil) are asked in turn, as before (#6544).
	var rolledUp map[string]bool
	for i, commit := range commits {
		if has, listed := rolledUp[commit.GetSHA()]; listed && !has {
			continue
		}
		checks, err := c.listChecksForSHA(ctx, owner, name, commit.GetSHA())
		if err != nil {
			return "", nil, err
		}
		if len(checks) > 0 {
			return commit.GetSHA(), checks, nil
		}
		// The newest commit's runs may be held for approval. It has no check run
		// either, but the row reports it as awaiting approval, so the panel lists
		// the held workflows instead of looking further back. Only the newest
		// commit: the row looks no further for held runs (#2024).
		if i == 0 {
			var held []dashboard.Check
			if held, rolledUp = c.beyondNewest(ctx, owner, name, commit.GetSHA(), len(commits) > 1); len(held) > 0 {
				return commit.GetSHA(), held, nil
			}
		}
	}

	return "", nil, nil
}

// beyondNewest is what the walk still asks once the newest commit has no
// check: its held workflows, and, when older commits follow and nothing is
// held, which of them have a rollup.
func (c *Client) beyondNewest(ctx context.Context, owner, name, sha string, older bool) ([]dashboard.Check, map[string]bool) {
	if held := c.heldWorkflowChecks(ctx, owner, name, sha); len(held) > 0 {
		return held, nil
	}
	if !older {
		return nil, nil
	}

	return nil, c.commitsWithRollup(ctx, owner, name)
}

// commitsWithRollup reads the default branch's newest commits in one GraphQL
// request and says, per commit it lists, whether it has a check rollup, so a
// branch whose newest commits carry no checks (a release bot's "[skip ci]"
// commits) doesn't cost two requests per commit to find the one that does
// (#6544). A commit with checks has a rollup, the same fact the Main branches
// row walks back by. A commit it doesn't list is unknown, not unchecked. It
// returns nil when the read can't be made or failed, and the caller then asks
// each commit in turn.
func (c *Client) commitsWithRollup(ctx context.Context, owner, name string) map[string]bool {
	// Without a credential the request can only be refused (as fetch does).
	if c.token == "" && !c.appAuthenticated && !c.userAuth {
		return nil
	}
	query, vars := checkedHistoryQuery([]branchRepo{{owner: owner, name: name}})
	var resp map[string]struct {
		DefaultBranchRef *struct {
			Target struct {
				History struct {
					Nodes []graphqlCommit `json:"nodes"`
				} `json:"history"`
			} `json:"target"`
		} `json:"defaultBranchRef"`
	}
	if err := c.graphqlDo(ctx, query, vars, &resp); err != nil {
		slog.Warn("github checked-commit lookup failed", "forge", dashboard.ForgeGitHub, "repo", owner+"/"+name, "error", err)

		return nil
	}
	repo, ok := resp["m0"]
	if !ok || repo.DefaultBranchRef == nil {
		return nil
	}
	rolledUp := map[string]bool{}
	for _, commit := range repo.DefaultBranchRef.Target.History.Nodes {
		rolledUp[commit.OID] = commit.StatusCheckRollup != nil
	}

	return rolledUp
}

// heldWorkflowChecks lists the workflow runs held for approval as checks. They
// finished as action_required and created no check runs, so the check-runs list
// never shows them (#1933). The run's own page carries GitHub's approve button.
// A failed lookup lists none, as a token that can't read Actions is expected;
// the rest of the list still stands. Whether anything is held is remembered per
// head commit, shared with the pill's lookup, so a commit with nothing held costs
// one Actions request a minute rather than one per panel open.
//
// One page is read, not paged through: a commit with more than a page of held
// workflows is not a case worth another request per open.
func (c *Client) heldWorkflowChecks(ctx context.Context, owner, name, sha string) []dashboard.Check {
	return slices.Clone(c.headWorkflowRuns(ctx, owner, name, sha, false).checks)
}

// headWorkflowRuns is the one workflow-runs read for a head commit, kept per
// commit for heldRunsTTL and shared by the row, the panel and the branch row.
// It sorts the runs into the two kinds that create no check run: the held ones
// and the ones that failed to start (#3305). trustUnknown says how a failed
// earlier read is taken: the row reads it as nothing found, so a token that
// can't read Actions isn't asked again for every pull request, and the panel
// asks again (#1966).
func (c *Client) headWorkflowRuns(ctx context.Context, owner, name, sha string, trustUnknown bool) heldAnswer {
	previous, cached := c.requiredChecks.cachedHeld(sha)
	if cached && (!previous.unknown || trustUnknown) {
		return previous
	}
	path := fmt.Sprintf("/repos/%s/%s/actions/runs", owner, name)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	opts := &ghsdk.ListWorkflowRunsOptions{HeadSHA: sha}
	opts.PerPage = perPage
	began := time.Now()
	runs, resp, err := c.restClient.Actions.ListRepositoryWorkflowRuns(ctx, owner, name, opts)
	if err != nil {
		// Through restError so a rate limit is recorded as for any other call.
		clientErr := c.restError(ctx, http.MethodGet, path, resp, err)
		// Logged once per head commit while the failure is remembered, not on
		// every panel open.
		if !cached || !previous.unknown {
			slog.Debug("github workflow runs unreadable", "forge", dashboard.ForgeGitHub, "repo", owner+"/"+name, "error", clientErr)
		}
		c.requiredChecks.storeUnknownHeld(sha, began)

		return heldAnswer{unknown: true}
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
	held, failed := sortWorkflowRuns(runs.WorkflowRuns)
	c.requiredChecks.storeRuns(sha, held, failed, began)

	return heldAnswer{held: len(held) > 0, checks: held, failed: failed}
}

// sortWorkflowRuns picks the held runs and the runs that failed to start out
// of a head commit's workflow runs, newest first. A rerun, or the
// pull_request and pull_request_target triggers, leave several runs of one
// workflow (#1946): a held workflow is listed once, and a workflow is failed
// only when its newest run is the one that did not start, so a rerun that went
// through clears it.
func sortWorkflowRuns(runs []*ghsdk.WorkflowRun) (held, failed []dashboard.Check) {
	seenHeld := map[int64]bool{}
	seenWorkflow := map[int64]bool{}
	for _, r := range runs {
		id := r.GetWorkflowID()
		newest := id == 0 || !seenWorkflow[id]
		seenWorkflow[id] = true
		if r.GetStatus() == "action_required" || r.GetConclusion() == "action_required" {
			if id == 0 || !seenHeld[id] {
				seenHeld[id] = true
				held = append(held, dashboard.Check{
					Name:       r.GetName(),
					State:      dashboard.CheckAwaitingApproval,
					URL:        r.GetHTMLURL(),
					Workflow:   nameInRun(r),
					WorkflowID: id,
				})
			}

			continue
		}
		if newest && r.GetConclusion() == "startup_failure" {
			failed = append(failed, dashboard.Check{
				Name:               r.GetName(),
				State:              dashboard.CheckFailure,
				ReportedConclusion: "startup_failure",
				URL:                r.GetHTMLURL(),
				Workflow:           nameInRun(r),
				WorkflowID:         id,
			})
		}
	}

	return held, failed
}

// listChecksForSHA is ListChecks' per-commit half: the check runs and the
// legacy commit statuses. Beside check runs the statuses are not read when the
// row's rollup counted none (#5101).
func (c *Client) listChecksForSHA(ctx context.Context, owner, name, sha string) ([]dashboard.Check, error) {
	runs, err := c.allCheckRuns(ctx, owner, name, sha)
	if err != nil {
		return nil, asClientError(err)
	}
	if len(runs) > 0 {
		checks := make([]dashboard.Check, 0, len(runs))
		for _, r := range runs {
			checks = append(checks, dashboard.Check{
				Name:  r.GetName(),
				State: checkStateFromRun(r),
				URL:   r.GetHTMLURL(),

				ReportedConclusion: reportedConclusion(r),
				ReportedStatus:     dashboard.UnknownWord(checkStateFromRun(r), r.GetStatus()),
				JobID:              r.GetID(),
				StartedAt:          runTime(r.StartedAt),
				CompletedAt:        runTime(r.CompletedAt),
			})
		}
		c.addFailureDetail(ctx, owner, name, runs, checks)
		c.attachRuns(ctx, owner, name, sha, checks)

		return c.withStatuses(ctx, owner, name, sha, checks), nil
	}

	// No check runs at all: either nothing's configured, or this repo's CI
	// still reports through the legacy commit-status API (a third-party CI, or
	// a repo with no Actions workflow). The statuses are all there is, so a
	// failed read fails the list.
	statuses, err := c.commitStatuses(ctx, owner, name, sha)
	if err != nil {
		return nil, err
	}

	return statuses, nil
}

// markRequired sets Check.Required from the base branch's protection.
// Two places can require a check on GitHub, and a classic branch
// protection rule isn't visible through the rules API (nor the reverse),
// so both are read: required_status_checks under branch protection
// (needs admin; 404 "Branch not protected" is a real "none"; refused, the
// branch's own summary is read instead) and the
// active rulesets' required_status_checks rule (readable with read
// access). A listed check is required. An unlisted one is advisory only
// when both lookups answered; otherwise it stays unknown (nil), because
// the unreadable source might be the one that requires it. It returns the
// names of the required checks that never reported. Failures here never fail the checks list
// itself.
func (c *Client) markRequired(ctx context.Context, owner, name, base string, checks []dashboard.Check) (unreported []string) {
	if base == "" {
		return nil
	}
	// Remembered per branch and dropped by a rule delivery, so opening a
	// panel again costs no protection or ruleset read (#6581).
	required, known := c.requiredContextSet(ctx, owner, name, base)

	for i := range checks {
		switch {
		case required[checks[i].Name]:
			checks[i].Required = new(true)
		case known:
			checks[i].Required = new(false)
		}
	}

	// A required context no check carries the name of never reported.
	reported := make(map[string]bool, len(checks))
	for _, ch := range checks {
		reported[ch.Name] = true
	}
	for context := range required {
		if !reported[context] {
			unreported = append(unreported, context)
		}
	}
	slices.Sort(unreported)

	return unreported
}

// protectionContexts adds the classic branch protection rule's required
// contexts to required, and reports whether the lookup gave a real answer and
// whether it failed in a way that may pass.
func (c *Client) protectionContexts(ctx context.Context, owner, name, base string, required map[string]bool) (known, failed bool) {
	path := fmt.Sprintf("/repos/%s/%s/branches/%s/protection/required_status_checks", owner, name, base)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	prot, resp, err := c.restClient.Repositories.GetRequiredStatusChecks(ctx, owner, name, base)
	switch {
	case err == nil:
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
		if prot.Contexts != nil {
			for _, ctxName := range *prot.Contexts {
				required[ctxName] = true
			}
		}
		if prot.Checks != nil {
			for _, rc := range *prot.Checks {
				required[rc.Context] = true
			}
		}

		return true, false
	// GitHub answers a 404 "Branch not protected" for a branch with no
	// classic rule; go-github maps it to ErrBranchNotProtected. An
	// insufficient token gets a plain 403/404 instead.
	case errors.Is(err, ghsdk.ErrBranchNotProtected):
		return true, false
	// A credential without admin rights is refused here, but may read the
	// branch, which names the same contexts (#5108).
	case !throttled(err) && refused(err):
		return c.branchSummaryContexts(ctx, owner, name, base, required)
	default:
		warnUnreadable(ctx, path, resp, err)
		slog.Debug("github branch protection unreadable, required stays unknown", "repo", owner+"/"+name, "branch", base, "error", err)

		return false, true
	}
}

// rulesetContexts adds the active rulesets' required_status_checks to
// required, and reports whether the lookup gave a real answer and whether it
// failed in a way that may pass.
func (c *Client) rulesetContexts(ctx context.Context, owner, name, base string, required map[string]bool) (known, failed bool) {
	rules, err := c.branchRules(ctx, owner, name, base)
	if err != nil {
		slog.Debug("github rulesets unreadable, required stays unknown", "repo", owner+"/"+name, "branch", base, "error", err)

		return false, !definitive(err)
	}
	for _, rule := range rules.RequiredStatusChecks {
		for _, rc := range rule.Parameters.RequiredStatusChecks {
			required[rc.Context] = true
		}
	}

	return true, false
}

// checkStateFromRun maps one check run's status/conclusion pair to a
// CheckState. GitHub's own conclusion values: success, failure, neutral,
// cancelled, skipped, timed_out, action_required, stale — neutral counts
// as passing the same way statusFromCheckRuns already treats it;
// stale counts as failing, since it blocks the
// pull request the same way a real failure does. A conclusion not listed here
// is unknown. The exception is
// action_required, which reads as awaiting approval: the rollup counts it as held
// (awaitingApproval), so the panel and the pill tell one story (#1933).
func checkStateFromRun(r *ghsdk.CheckRun) dashboard.CheckState {
	return checkStateOf(r.GetStatus(), r.GetConclusion())
}

// checkStateOf is checkStateFromRun for a status and conclusion in the REST
// API's lower case words, whichever API they were read from.
func checkStateOf(status, conclusion string) dashboard.CheckState {
	if status != "completed" {
		// Only in_progress has a log to read. The other statuses GitHub
		// documents (queued, waiting, pending, requested) have not started,
		// and the rollup counts them as waiting. Any other word is one the
		// code cannot grade, which is not a wait.
		switch status {
		case "in_progress":
			return dashboard.CheckRunning
		case "queued", "waiting", "pending", "requested":
			return dashboard.CheckQueued
		default:
			return dashboard.CheckUnknown
		}
	}
	switch conclusion {
	case "success", "neutral":
		return dashboard.CheckSuccess
	case "skipped":
		return dashboard.CheckSkipped
	case "cancelled":
		return dashboard.CheckCancelled
	case "timed_out":
		return dashboard.CheckTimedOut
	case "action_required":
		return dashboard.CheckAwaitingApproval
	case "failure", "stale", "startup_failure":
		return dashboard.CheckFailure
	default:
		// A conclusion GitHub added later: not a failure, or a pill would turn
		// red over a word nobody has read.
		return dashboard.CheckUnknown
	}
}

// reportedConclusion is the conclusion GitHub gave a finished check run, word
// for word, or "" while it is still going. The page, not the server, decides
// what neutral, stale or action_required mean.
func reportedConclusion(r *ghsdk.CheckRun) string {
	if r.GetStatus() != "completed" {
		return ""
	}

	return r.GetConclusion()
}

// checkStateFromCombinedState maps the legacy commit-status API's own
// per-status state — pending, success, error, or failure — to a
// CheckState. "pending" is the closest of the two aggregate states this
// API can report to CheckRunning: the legacy status API has no separate
// "queued" distinction.
func checkStateFromCombinedState(state string) dashboard.CheckState {
	switch state {
	case "success":
		return dashboard.CheckSuccess
	case "failure", "error":
		return dashboard.CheckFailure
	case "pending":
		return dashboard.CheckRunning
	default:
		return dashboard.CheckUnknown
	}
}

func statusFromCombinedState(state string) dashboard.CIStatus {
	switch state {
	case "success":
		return dashboard.CISuccess
	case "failure", "error":
		return dashboard.CIFailure
	case "pending":
		return dashboard.CIPending
	default:
		return dashboard.CINone
	}
}

// restRequestedReviewerLogins lists the logins of the users asked to review a
// pull request, from the REST list response, which carries them for free.
func restRequestedReviewerLogins(users []*ghsdk.User) []string {
	logins := make([]string, 0, len(users))
	for _, u := range users {
		if login := u.GetLogin(); login != "" {
			logins = append(logins, login)
		}
	}

	return logins
}

var logFetchTimeout = dashboard.ExcerptReadTimeout

// runTime is a check run's timestamp as the forge sent it, nil when it sent
// none. GitHub zeroes the end of a run that hasn't finished.
func runTime(t *ghsdk.Timestamp) *time.Time {
	if t == nil || t.IsZero() {
		return nil
	}
	v := t.Time

	return &v
}

// addFailureDetail fills FailedStep and Excerpt on the failed GitHub Actions
// jobs among runs (#697). It is best effort: a check run that isn't an
// Actions job, a job or log the token can't read, or expired logs leave the
// check as it was, with the link to the run.
// At most dashboard.MaxExcerptJobs failed jobs are read, each costing up to
// three requests, so a run with dozens of failures can't turn opening the
// inspector into a request storm.
func (c *Client) addFailureDetail(ctx context.Context, owner, name string, runs []*ghsdk.CheckRun, checks []dashboard.Check) {
	detailed := 0
	for i, r := range runs {
		if checks[i].State != dashboard.CheckFailure && checks[i].State != dashboard.CheckTimedOut {
			continue
		}
		if detailed == dashboard.MaxExcerptJobs {
			return
		}
		detailed++
		step, isJob := c.failedStep(ctx, owner, name, r.GetID())
		if !isJob {
			// Not an Actions job the token can read, so it has no log to
			// read either.
			continue
		}
		checks[i].FailedStep = step
		checks[i].Excerpt = c.logExcerpt(ctx, owner, name, r.GetID())
	}
}

// failedStep names the first step of Actions job id that failed, or "". The
// bool says whether id is an Actions job the token can read at all.
func (c *Client) failedStep(ctx context.Context, owner, name string, id int64) (string, bool) {
	path := fmt.Sprintf("/repos/%s/%s/actions/jobs/%d", owner, name, id)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	job, resp, err := c.restClient.Actions.GetWorkflowJobByID(ctx, owner, name, id)
	if err != nil {
		warnUnreadable(ctx, path, resp, err)
		slog.Debug("github job unavailable", "path", path, "err", err)

		return "", false
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
	for _, step := range job.Steps {
		switch step.GetConclusion() {
		case "failure", "timed_out":
			return step.GetName(), true
		}
	}

	return "", true
}

// logExcerpt returns the tail of Actions job id's log as plain text, or "".
// GitHub answers the logs request with a redirect to a short-lived blob URL;
// that blob is fetched without the token, asking only for its last bytes.
func (c *Client) logExcerpt(ctx context.Context, owner, name string, id int64) string {
	path := fmt.Sprintf("/repos/%s/%s/actions/jobs/%d/logs", owner, name, id)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	loc, resp, err := c.restClient.Actions.GetWorkflowJobLogs(ctx, owner, name, id, 0)
	if err != nil {
		slog.Debug("github job log unavailable", "path", path, "err", err)

		return ""
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)

	blob, cancel, err := c.fetchLogBlob(ctx, loc, dashboard.ExcerptReadWindow)
	if err != nil {
		return ""
	}
	defer cancel()
	defer func() { _ = blob.Body.Close() }()
	if blob.StatusCode != http.StatusOK && blob.StatusCode != http.StatusPartialContent {
		return ""
	}
	body, skipped, err := readTail(blob.Body, dashboard.ExcerptReadWindow)
	if err != nil {
		return ""
	}
	partial := skipped || blob.StatusCode == http.StatusPartialContent

	return dashboard.LogExcerpt(string(body), partial)
}

// SetOwnBot says which App this board acts as. An auto-merge that App's bot
// armed is a person's click made through the dashboard, so it never counts as
// automation. With no App in use the board acts as a token user, a person, so
// any bot counts. With an App in use but its slug unknown the App's account
// can't be told from another bot's, so nothing counts.
func (c *Client) SetOwnBot(login string, appInUse bool) {
	c.ownBotLogin = botSlug(login)
	c.appInUse = appInUse
}

// armedByAutomation is true when a bot other than this app armed the merge,
// and false while an App is in use but its slug is unknown.
func (c *Client) armedByAutomation(r *graphqlAutoMergeRequest) bool {
	if r == nil || r.EnabledBy == nil {
		return false
	}

	return c.isAutomation(r.EnabledBy.Typename == "Bot", r.EnabledBy.Login)
}

func (c *Client) armedByAutomationREST(m *ghsdk.PullRequestAutoMerge) bool {
	if m == nil || m.EnabledBy == nil {
		return false
	}

	return c.isAutomation(m.EnabledBy.GetType() == "Bot", m.EnabledBy.GetLogin())
}

func (c *Client) isAutomation(bot bool, login string) bool {
	if !bot {
		return false
	}
	if !c.appInUse {
		return true
	}

	return c.ownBotLogin != "" && botSlug(login) != c.ownBotLogin
}

// heldByForge names GitHub as the holder of an enabled auto-merge, and nobody
// when it's off (#1596).
func heldByForge(enabled bool) dashboard.AutoMergeHolder {
	if enabled {
		return dashboard.AutoMergeHeldByForge
	}

	return ""
}

// logger is the client's logger, or slog's default when none was set.
func (c *Client) logger() *slog.Logger {
	if c.log != nil {
		return c.log
	}

	return slog.Default()
}

// editedByOthers: a Dependabot pull request whose branch holds a commit
// Dependabot didn't write. Dependabot refuses to rebase such a branch, so the
// dashboard offers Update branch instead (#4023). It is false for any other
// author, where several commit authors are ordinary, and true when the branch
// has more commits than the query read, since it can't be vouched for.
func editedByOthers(p graphqlPullRequest) bool {
	author := botSlug(authorLogin(p.Author))
	if author != "dependabot" {
		return false
	}
	if p.BranchCommits.TotalCount > len(p.BranchCommits.Nodes) {
		return true
	}
	for _, n := range p.BranchCommits.Nodes {
		who := n.Commit.Author.Name
		if n.Commit.Author.User != nil {
			who = n.Commit.Author.User.Login
		}
		if botSlug(who) != author {
			return true
		}
	}

	return false
}

// botSlug is a login without its "[bot]" suffix, since GraphQL names a bot's
// pull request author "dependabot" but its commits "dependabot[bot]".
func botSlug(login string) string {
	return strings.TrimSuffix(strings.ToLower(login), "[bot]")
}

// requestError says which request an error came from. It is tagged where the
// request is made, since only there is it known whether the repositories were
// being listed or queried (#4977).
type requestError struct {
	request dashboard.FailedRequest
	err     error
}

func (e *requestError) Error() string { return e.err.Error() }
func (e *requestError) Unwrap() error { return e.err }

// inRequest tags err with the request it came from, and leaves nil and an
// error that is already tagged as they are.
func inRequest(request dashboard.FailedRequest, err error) error {
	if err == nil {
		return nil
	}
	if _, tagged := errors.AsType[*requestError](err); tagged {
		return err
	}

	return &requestError{request: request, err: err}
}

// requestOf is the request err was tagged with, the whole refresh when it
// wasn't.
func requestOf(err error) dashboard.FailedRequest {
	if tagged, ok := errors.AsType[*requestError](err); ok {
		return tagged.request
	}

	return dashboard.FailedRequestRefresh
}
