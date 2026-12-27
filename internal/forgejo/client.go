// Package forgejo is a client for the pieces of the Forgejo API
// (Gitea-compatible) forge-dashboard needs — the same shape as
// internal/github, against a different API under a self-hosted host.
// Driven by code.gitea.io/sdk/gitea, the official Gitea Go client and the
// one Forgejo's own API compatibility targets, rather than hand-rolled
// requests.
package forgejo

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgereply"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
	"github.com/alrayyes/forge-dashboard/internal/workflowfile"
)

var (
	// errForgeRefused introduces the reason Forgejo gave for refusing a call.
	errForgeRefused = errors.New("refused")
	// errLabelMissing is a rebase label the repo doesn't have.
	errLabelMissing = errors.New("label missing")
)

// pageLimit is the page size used for every paginated list call. Forgejo's
// default per-page maximum is 50 unless an instance admin raises it, so
// this stays conservative rather than assuming a larger limit was set.
const pageLimit = 50

// Client talks to a Forgejo instance's API as an authenticated user.
type Client struct {
	*clientState
	// sdk is bound to one call's context by withContext, so concurrent calls
	// never share one (the SDK keeps a single context per client).
	sdk *gitea.Client
}

// clientState is everything a Client shares between its per-call copies.
type clientState struct {
	token       string
	webhookPath string
	// instanceURL and httpClient exist only for listActionRunJobs' own
	// raw-HTTP fallback — see its doc comment for why the SDK's typed
	// method can't be used for that one call. Trimmed the same way the
	// SDK trims its own internal c.url, so the two build identical
	// request URLs.
	instanceURL string
	httpClient  *http.Client
	// rawTransport is httpClient's transport before SetStats wraps it.
	rawTransport http.RoundTripper

	// recorder persists a request_log entry for every outbound request
	// this Client makes (#482) — always non-nil (NewClient defaults it
	// to requestlog.NoopRecorder{}), so every call site can call it
	// unconditionally.
	recorder requestlog.Recorder

	// workflows keeps what each version of a workflow file declares.
	workflows workflowfile.Cache

	// reviews caches each pull request's review state by its updated_at,
	// so the per-PR reviews call (see reviewState) only repeats when the
	// PR changed. Forgejo bumps updated_at when a review is submitted.
	reviewsMu sync.Mutex
	reviews   map[string]cachedReview

	// comments keeps what each open item's newest comment was as of its update
	// time, so the comment read only repeats when the item changed (#8177).
	comments *lastComments

	// notices keeps what was read for the unread notifications.
	notices *noticeAccount

	// dependencies keeps what the last read of each open issue's dependencies
	// said, so an issue with none isn't read again until it changes (#8047).
	dependencies *dependencyCache

	// retargeted is when this app last moved each pull request's base, by
	// stackKey. See ReadStackMemberChecks.
	retargeted sync.Map

	// schedule caches whether a merge is scheduled on the forge, by pull
	// request, from the last successful timeline read (#1571).
	scheduleMu  sync.Mutex
	schedule    map[string]cachedSchedule
	scheduleSeq uint64

	// conflicts times how long an unmergeable pull request on a moved base
	// reads Checking before it reads Conflicting (#3304).
	conflicts *conflictTracker

	// upToDate remembers each base branch's up-to-date rule (#3428).
	upToDate *dashboard.UpToDateRuleCache

	// required remembers each base branch's required status contexts (#4442).
	required requiredGlobsCache

	// version is the instance's major version, read from /version (see
	// versionCache).
	version versionCache

	// finishedJobs keeps the job list of each finished run (see finishedJobs).
	finishedJobs *finishedJobs
	// jobTimes keeps the times of finished job attempts (see addJobTimes).
	jobTimes *jobTimes

	// advisoryScanner, when set, makes ReadMainBranch fill a row's
	// advisories from the default branch's lockfiles; advisories remembers
	// each repo's last answer.
	advisoryScanner AdvisoryScanner
	// scheduledRuns, when set, is told of the scheduled runs a row's read saw.
	scheduledRuns dashboard.ScheduledRunRecorder
	// listCalls are the dialog's reads in flight, by repo, so opens that overlap
	// share one.
	listMu    sync.Mutex
	listCalls map[string]*listCall
	// listJoined counts opens that joined a read in flight, for tests to wait on.
	listJoined atomic.Int32
	advisories *advisoryCache
	// advisoryReads counts the background reads in flight, for tests to wait on.
	advisoryReads sync.WaitGroup
	// advisoryDeadline overrides advisoryDeadline; zero keeps it. For tests.
	advisoryDeadline time.Duration
	// excerpts keeps the log excerpt of each finished failed job.
	excerpts *excerptCache
	// excerptTimeout bounds one job log read for an excerpt.
	excerptTimeout time.Duration
	// jobTimeBudget bounds the job time reads of one checks list.
	jobTimeBudget time.Duration

	// hookGaveUp remembers, by repo, the events a hook of ours still lacked
	// after the dashboard replaced it, so a forge that can't hold them is not
	// written to again every hour (#5325).
	hookGaveUp sync.Map

	// milestoneClosed keeps each milestone's closed issue count, by repo and
	// milestone, so the read repeats only when the forge's own count moves.
	milestoneClosed sync.Map
	// milestoneCounts keeps each milestone's issue-only counts for the
	// milestones list, by repo and ID, with the forge's own counts they
	// were read at.
	milestoneCounts sync.Map
}

// cachedReview is one pull request's review state as of updatedAt.
type cachedReview struct {
	updatedAt time.Time
	state     *dashboard.ReviewState
	// comments is the sum of the reviews' inline comments (#1335).
	comments int
}

// NewClient returns a Client against instanceURL (e.g.
// "https://git.higherlearning.eu"). It authenticates with token, or with
// SetBearerSource's when token is empty.
// recorder is variadic, not a plain trailing parameter, purely so every
// existing call site (tests included) keeps compiling unchanged (#482)
// — pass one to have every outbound request persisted, or omit it (or
// pass nil) to get requestlog.NoopRecorder{}, the same as before this
// parameter existed.
func NewClient(instanceURL, token string, recorder ...requestlog.Recorder) *Client {
	// A dedicated Transport, not the zero value's shared
	// http.DefaultTransport: httptest.Server.Close() calls
	// http.DefaultTransport.CloseIdleConnections() as a documented side
	// effect, which is process-wide, not scoped to the server being
	// closed. With every Client sharing that default, one parallel
	// test's server teardown could yank the connection out from under a
	// completely different Client's in-flight request against its own
	// httptest server — confirmed live as a flaky
	// "CloseIdleConnections called" failure in TestEnsureWebhook_*.
	rawTransport := forgereply.Transport(&http.Transport{})
	httpClient := &http.Client{Timeout: 30 * time.Second, Transport: rawTransport}
	opts := []gitea.ClientOption{
		gitea.SetHTTPClient(httpClient),
		// Skips the server-version probe NewClient otherwise makes on
		// every construction: this client only ever calls endpoints
		// that have been stable since Gitea 1.11, so there's nothing to
		// gate on a version check for.
		gitea.SetGiteaVersion(""),
	}
	if token != "" {
		opts = append(opts, gitea.SetToken(token))
	}

	sdk, err := gitea.NewClient(instanceURL, opts...)
	if err != nil {
		// SetHTTPClient, SetToken and SetGiteaVersion("") never fail,
		// and SetGiteaVersion("") disables the one check (a server-version
		// probe) that otherwise could — this can't actually happen.
		panic(fmt.Sprintf("forgejo: unexpected client construction error: %v", err))
	}

	rec := requestlog.Recorder(requestlog.NoopRecorder{})
	if len(recorder) > 0 && recorder[0] != nil {
		rec = recorder[0]
	}

	return &Client{sdk: sdk, clientState: &clientState{
		token:          token,
		instanceURL:    strings.TrimSuffix(instanceURL, "/"),
		httpClient:     httpClient,
		recorder:       rec,
		rawTransport:   rawTransport,
		reviews:        map[string]cachedReview{},
		comments:       newLastComments(),
		notices:        &noticeAccount{},
		dependencies:   newDependencyCache(),
		schedule:       map[string]cachedSchedule{},
		conflicts:      newConflictTracker(),
		upToDate:       &dashboard.UpToDateRuleCache{},
		finishedJobs:   newFinishedJobs(maxFinishedJobs),
		jobTimes:       newJobTimes(maxJobTimes),
		excerpts:       newExcerptCache(maxExcerpts),
		excerptTimeout: dashboard.ExcerptReadTimeout,
		jobTimeBudget:  jobTimeBudget,
		advisories:     newAdvisoryCache(),
	}}
}

// recordRequest builds and persists this call's own request_log entry
// via c.recorder — never let a Record failure affect the caller (see
// requestlog.Recorder's own doc comment): logged and otherwise
// swallowed. Forgejo reports no rate-limit budget of its own, so this
// client's entries never carry rate-limit fields (all left nil), unlike
// GitHub's.
func (c *Client) recordRequest(ctx context.Context, method, endpoint string, statusCode int, outcome string) {
	e := requestlog.Entry{
		LoggedAt:   time.Now().UTC(),
		Forge:      dashboard.ForgeForgejo,
		Method:     method,
		Endpoint:   endpoint,
		StatusCode: statusCode,
		Outcome:    outcome,
	}
	if err := c.recorder.Record(ctx, e); err != nil {
		slog.Warn("could not record outbound request", "forge", dashboard.ForgeForgejo, "error", err)
	}
}

// SetStats counts every request this client makes in counters, under
// credential, tagged with the kind and repo the request's context carries.
// Call it right after construction, before the client makes a request. Every
// SDK call goes through c.httpClient, so this sees them all, not only the
// ones recordRequest logs. Nil counters count nothing.
func (c *Client) SetStats(counters *apistats.Counters, credential string) {
	c.httpClient.Transport = apistats.Transport(c.rawTransport, counters, string(dashboard.ForgeForgejo), credential)
}

// withContext returns a copy of c whose SDK calls run under ctx, so the kind and
// repo tags ctx carries travel with each request and a concurrent call can't
// swap them. The copy shares c's caches and settings. Call it as
// `c = c.withContext(ctx)` at the top of each method that talks to the forge.
func (c *Client) withContext(ctx context.Context) *Client {
	sdk, err := newSDK(c.instanceURL, c.httpClient, c.token)
	if err != nil {
		// newSDK never fails (see NewClient); keep the shared one rather than panic.
		return c
	}
	sdk.SetContext(ctx)

	return &Client{clientState: c.clientState, sdk: sdk}
}

// newSDK builds the Gitea SDK client over httpClient. It makes no request: the
// version probe is switched off.
func newSDK(instanceURL string, httpClient *http.Client, token string) (*gitea.Client, error) {
	opts := []gitea.ClientOption{gitea.SetHTTPClient(httpClient), gitea.SetGiteaVersion("")}
	if token != "" {
		opts = append(opts, gitea.SetToken(token))
	}
	sdk, err := gitea.NewClient(instanceURL, opts...)
	if err != nil {
		return nil, fmt.Errorf("forgejo: build sdk client: %w", err)
	}

	return sdk, nil
}

// SetWebhookPath tells Client the path (not the full URL — see
// dashboard.WebhookTargetsPath) this account's own Forgejo webhook
// endpoint lives at, e.g. "/api/webhooks/forgejo/<token>". Left unset,
// HasWebhook always reports false without calling the forge at all —
// the same "optional, degrades quietly" shape RateLimit's nil pointer
// already uses elsewhere in this codebase.
func (c *Client) SetWebhookPath(path string) {
	c.webhookPath = path
}

// HasWebhook implements dashboard.WebhookChecker: does repo owner/name
// already have a webhook whose target URL is this account's own
// webhook endpoint. Forgejo's hooks API has no separate read-only
// scope — listing needs the same write:repository scope creating one
// does (see #234's research, cited on settings.html's token
// instructions).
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
// none does — shared by HasWebhook (which always matches against
// c.webhookPath) and EnsureWebhook (which matches against whatever
// path its own targetURL argument carries, independent of whether
// SetWebhookPath was ever called on this Client at all).
func (c *Client) findOwnHook(ctx context.Context, owner, name, wantPath string) (*gitea.Hook, error) {
	hooks, err := c.findOwnHooks(ctx, owner, name, wantPath)
	if err != nil || len(hooks) == 0 {
		return nil, err
	}

	return hooks[0], nil
}

// findOwnHooks is findOwnHook for every match, in the forge's order. There is
// more than one only after a replacement whose delete failed.
func (c *Client) findOwnHooks(ctx context.Context, owner, name, wantPath string) ([]*gitea.Hook, error) {
	c = c.withContext(ctx)
	path := fmt.Sprintf("/repos/%s/%s/hooks", owner, name)
	opt := gitea.ListHooksOptions{PageSize: pageLimit}
	var found []*gitea.Hook

	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		hooks, resp, err := c.sdk.ListRepoHooks(owner, name, opt)
		if err != nil {
			return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, h := range hooks {
			if dashboard.WebhookTargetsPath(h.Config["url"], wantPath) {
				found = append(found, h)
			}
		}
		if resp.NextPage == 0 {
			break
		}
		opt.Page = resp.NextPage
	}

	return found, nil
}

// forgejoWebhookEvents is the event list of the webhook this dashboard
// creates and maintains on each repository. Forgejo's "pull_request" and
// "issues" types already cover comments and reviews on the items they name
// (routers/api/v1/utils/hook.go), so the comment and review names below are
// explicit rather than the fix; the fix for a stale "Last activity" sort
// (#1552) is on GitHub, whose "issues" and "pull_request" events do not carry
// comments. Names are Forgejo's own hook event types
// (modules/webhook/type.go). The two action_run names are what make a rerun
// of an Actions run reach us: a rerun posts no commit status of its own until
// a job ends, so without them a branch pill stays on the old run. Forgejo has
// no commit status event, so the CI poll (dashboard.PollCI) reads those.
// release is subscribed for when a row shows one (#5249). delete is what a
// deleted branch sends instead of a push (#8055). fork moves the row's fork
// count; a star sends nothing, so that count moves at the next read. package
// is what a branch row's package pill is read from.
var forgejoWebhookEvents = []string{
	"pull_request", "issues", "issue_comment", "pull_request_comment",
	"pull_request_review_comment", "pull_request_review_approved",
	"pull_request_review_rejected", "push", "delete",
	"action_run_failure", "action_run_success", "release", "fork", "package",
}

// EnsureWebhook implements dashboard.WebhookManager: create a webhook
// targeting targetURL if owner/name has none yet, or bring an existing
// one (found by matching targetURL's own path, not c.webhookPath — this
// method is self-contained even if SetWebhookPath was never called)
// back to active with the right config rather than creating a second,
// duplicate hook.
//
// It always writes an existing hook, so a changed secret gets replaced. The
// post-refresh pass calls it only for a repo whose snapshot shows no hook, so
// a write there means the snapshot was stale: one idempotent PATCH, after
// which the next refresh sees the hook and leaves the repo to UpgradeWebhook.
func (c *Client) EnsureWebhook(ctx context.Context, owner, name, targetURL, secret string) error {
	c = c.withContext(ctx)
	u, err := url.Parse(targetURL)
	if err != nil {
		return fmt.Errorf("forgejo: invalid webhook target URL: %w", err)
	}

	existing, err := c.findOwnHook(ctx, owner, name, u.Path)
	if err != nil {
		return err
	}

	config := map[string]string{
		"url":          targetURL,
		"content_type": "json",
		"secret":       secret,
	}

	if existing != nil {
		return c.editHook(ctx, owner, name, existing.ID, config)
	}

	return c.createHook(ctx, owner, name, config)
}

// createHook POSTs a new hook with the current event list.
func (c *Client) createHook(ctx context.Context, owner, name string, config map[string]string) error {
	c = c.withContext(ctx)
	path := fmt.Sprintf("/repos/%s/%s/hooks", owner, name)
	slog.Debug("forgejo request", "method", http.MethodPost, "url", path)
	// HookTypeGitea, not a "forgejo" one: this SDK version has no such
	// constant, and Forgejo's API accepts the Gitea-compatible type
	// name the same way it accepts X-Gitea-Signature as a fallback for
	// deliveries (see handleForgejoWebhook's own doc comment).
	_, resp, err := c.sdk.CreateRepoHook(owner, name, gitea.CreateHookOption{
		Type:   gitea.HookTypeGitea,
		Config: config,
		Events: forgejoWebhookEvents,
		Active: true,
	})
	if err != nil {
		return c.forgejoError(ctx, http.MethodPost, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodPost, path, resp.StatusCode, requestlog.OutcomeSuccess)

	return nil
}

// editHook PATCHes hook id back to active with config and the current event
// list.
func (c *Client) editHook(ctx context.Context, owner, name string, id int64, config map[string]string) error {
	c = c.withContext(ctx)
	path := fmt.Sprintf("/repos/%s/%s/hooks/%d", owner, name, id)
	slog.Debug("forgejo request", "method", http.MethodPatch, "url", path)
	active := true
	resp, err := c.sdk.EditRepoHook(owner, name, id, gitea.EditHookOption{
		Config: config,
		Events: forgejoWebhookEvents,
		Active: &active,
	})
	if err != nil {
		return c.forgejoError(ctx, http.MethodPatch, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodPatch, path, resp.StatusCode, requestlog.OutcomeSuccess)

	return nil
}

// Instance implements dashboard.InstanceHost: the address this client talks to.
func (c *Client) Instance() string {
	return c.instanceURL
}

// UpgradeWebhook implements dashboard.WebhookUpgrader: one hooks listing, and
// a PATCH only when this app's hook is switched off or lacks an event it
// subscribes to now. When the PATCH can't add the events it lists again and
// replaces the hook (a POST, then a DELETE of every old copy of ours, then one
// more listing); it also removes copies left by a replacement whose delete
// failed. If the PATCH worked but the read-back or the replacement failed, it
// reports the error, and the retry repeats the PATCH and the replacement for
// as long as the failure lasts. While the forge also keeps failing the
// DELETE, each retry adds a hook.
func (c *Client) UpgradeWebhook(ctx context.Context, owner, name, targetURL, secret string) (bool, error) {
	u, err := url.Parse(targetURL)
	if err != nil {
		return false, fmt.Errorf("forgejo: invalid webhook target URL: %w", err)
	}
	hooks, err := c.findOwnHooks(ctx, owner, name, u.Path)
	if err != nil || len(hooks) == 0 {
		return false, err
	}
	repoKey := owner + "/" + name
	if good := goodHook(hooks); good != nil {
		c.hookGaveUp.Delete(repoKey)

		return c.deleteStale(ctx, owner, name, hooks, good)
	}
	existing := hooks[0]
	missing := missingEvents(existing.Events)
	gaveUp, _ := c.hookGaveUp.Load(repoKey)
	settled := len(missing) > 0 && gaveUp == strings.Join(missing, ",")
	if settled && existing.Active {
		return false, nil
	}
	config := map[string]string{"url": targetURL, "content_type": "json", "secret": secret}
	if err := c.editHook(ctx, owner, name, existing.ID, config); err != nil {
		return false, err
	}
	if len(missing) == 0 || settled {
		return true, nil
	}

	// Forgejo's hook PATCH leaves the action_run events as they were
	// (routers/api/v1/utils/hook.go, v16), so read the hook back and, when it
	// still lacks something, replace it.
	after, err := c.findOwnHooks(ctx, owner, name, u.Path)
	if err != nil || len(after) == 0 || goodHook(after) != nil {
		return true, err
	}

	return true, c.replaceHook(ctx, owner, name, u.Path, after, config)
}

// goodHook is the first of hooks that is on and has every event, or nil.
func goodHook(hooks []*gitea.Hook) *gitea.Hook {
	for _, h := range hooks {
		if h.Active && dashboard.WebhookCoversEvents(h.Events, forgejoWebhookEvents) {
			return h
		}
	}

	return nil
}

// deleteStale deletes the hooks of ours other than good, which are copies a
// replacement left behind when its delete failed. It reports whether it
// deleted any.
func (c *Client) deleteStale(ctx context.Context, owner, name string, hooks []*gitea.Hook, good *gitea.Hook) (bool, error) {
	deleted := false
	for _, h := range hooks {
		if h.ID == good.ID {
			continue
		}
		if err := c.deleteHook(ctx, owner, name, h.ID); err != nil {
			return deleted, err
		}
		deleted = true
	}

	return deleted, nil
}

// replaceHook makes a new hook and then deletes every hook in old, so a
// failure never leaves the repo with none and a retry leaves one, not a pile.
// When the new one still lacks events the forge won't keep, it remembers that
// and says what to tick by hand.
func (c *Client) replaceHook(ctx context.Context, owner, name, wantPath string, old []*gitea.Hook, config map[string]string) error {
	if err := c.createHook(ctx, owner, name, config); err != nil {
		return err
	}
	for _, h := range old {
		if err := c.deleteHook(ctx, owner, name, h.ID); err != nil {
			return err
		}
	}
	again, err := c.findOwnHook(ctx, owner, name, wantPath)
	if err != nil || again == nil || dashboard.WebhookCoversEvents(again.Events, forgejoWebhookEvents) {
		return err
	}
	left := missingEvents(again.Events)
	c.hookGaveUp.Store(owner+"/"+name, strings.Join(left, ","))
	slog.Warn("forgejo webhook still lacks events after it was replaced; tick them in the hook's settings by hand",
		"repo", owner+"/"+name, "missing", left)

	return nil
}

// missingEvents lists the events in forgejoWebhookEvents that are not in have.
func missingEvents(have []string) []string {
	var out []string
	for _, e := range forgejoWebhookEvents {
		if !slices.Contains(have, e) {
			out = append(out, e)
		}
	}

	return out
}

// deleteHook removes hook id.
func (c *Client) deleteHook(ctx context.Context, owner, name string, id int64) error {
	c = c.withContext(ctx)
	path := fmt.Sprintf("/repos/%s/%s/hooks/%d", owner, name, id)
	slog.Debug("forgejo request", "method", http.MethodDelete, "url", path)
	resp, err := c.sdk.DeleteRepoHook(owner, name, id)
	if err != nil {
		return c.forgejoError(ctx, http.MethodDelete, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodDelete, path, resp.StatusCode, requestlog.OutcomeSuccess)

	return nil
}

// RewriteWebhookSecret implements dashboard.WebhookSecretRewriter: one hooks
// listing, and a PATCH of this app's hook whatever its state, since Forgejo
// never returns the secret to compare. It never creates a hook.
func (c *Client) RewriteWebhookSecret(ctx context.Context, owner, name, targetURL, secret string) (bool, error) {
	u, err := url.Parse(targetURL)
	if err != nil {
		// The parse error quotes the URL, which carries the webhook token.
		return false, errInvalidTargetURL
	}
	existing, err := c.findOwnHook(ctx, owner, name, u.Path)
	if err != nil || existing == nil {
		return false, err
	}
	config := map[string]string{"url": targetURL, "content_type": "json", "secret": secret}
	if err := c.editHook(ctx, owner, name, existing.ID, config); err != nil {
		return false, err
	}

	return true, nil
}

// forgejoError turns a failed gitea SDK call into the reason a person
// reading the dashboard's forge-health error actually needs: the
// instance's own error message (already extracted from the response body
// by the SDK), plus a Retry-After wait (RFC 9110 §10.2.3) where a
// fronting proxy or the instance itself sent one — Forgejo has no
// built-in rate limiting of its own, but this still covers an instance
// sitting behind one that does. The SDK's *Response is populated even on
// a failed request, which is what makes the header still readable here;
// a nil resp means the request never got a response at all.
// forgejoError is a method, not a free function, because it also
// persists this call's own request_log entry (#482) — it's the one
// choke point every REST call site's failure path already returns
// through, which makes it the natural place to do that rather than
// repeating the same call at every site.
func (c *Client) forgejoError(ctx context.Context, method, path string, resp *gitea.Response, err error) error {
	clientErr, statusCode := classifyForgejoError(method, path, resp, err)
	c.recordRequest(ctx, method, path, statusCode, string(clientErr.Kind))
	if resp != nil {
		forgereply.Warn(ctx, dashboard.ForgeForgejo, method, path, resp.Response, err)
	}

	return clientErr
}

// noResponseKind is the kind of a request that got no response. One never sent
// because the token could not be had keeps the kind the token's source gave
// it, so a refused sign-in is not read as the forge being unreachable (#7192),
// and says so.
func noResponseKind(err error) (dashboard.ForgeErrorKind, bool) {
	if clientErr, ok := errors.AsType[*dashboard.ClientError](err); ok {
		return clientErr.Kind, clientErr.TokenNotRenewed
	}

	return dashboard.ForgeErrorUnreachable, false
}

// classifyForgejoError is forgejoError without the request log entry, and the
// status code it would log.
func classifyForgejoError(method, path string, resp *gitea.Response, err error) (*dashboard.ClientError, int) {
	msg := err.Error()
	kind, tokenNotRenewed := noResponseKind(err)
	statusCode := 0
	upstreamStatus := 0
	var rateLimit *dashboard.RateLimit
	// A reply cut off or timed out while it was read arrives with a response
	// but no complete one, so it is no-response like a reset connection, held
	// and retried like one (#4977). An error status keeps what it said, so
	// only a successful one is read this way. Read from err as it was
	// returned, which is before it became text.
	fault := dashboard.FaultOf(err)
	cutOff := resp != nil && resp.StatusCode/100 == 2 && fault != ""
	if resp != nil && !cutOff {
		if retryAfter := resp.Header.Get("Retry-After"); retryAfter != "" {
			msg += fmt.Sprintf(" (retry after %ss)", retryAfter)
		}
		kind = forgeErrorKind(resp.StatusCode)
		statusCode = resp.StatusCode
		// The forge's own 5xx is not a refusal of this request, so asking
		// again can work. Forgejo sends no request id to carry with it.
		if statusCode >= http.StatusInternalServerError && statusCode < 600 {
			upstreamStatus = statusCode
		}
		if kind == dashboard.ForgeErrorRateLimited {
			rateLimit = rateLimitFromRetryAfter(resp.Header.Get("Retry-After"), time.Now())
		}
	}
	// A raw request's error already says "refused: why".
	reason := fmt.Errorf("%w: %s", errForgeRefused, msg)
	if errors.Is(err, errForgeRefused) {
		reason = err
	}
	wrapped := fmt.Errorf("forgejo: %s %s: %w", method, path, reason)
	// A success reply the decoder rejected is not the forge refusing, and the
	// decoder's text is not the forge speaking: this shape keeps ForgeMessage
	// from showing it to a person.
	unreadable := resp != nil && resp.StatusCode/100 == 2 && dashboard.Undecodable(err)
	if unreadable {
		wrapped = fmt.Errorf("forgejo: unreadable reply to %s %s: %w", method, path, err)
	}

	clientErr := &dashboard.ClientError{Kind: kind, Err: wrapped, RateLimit: rateLimit, UpstreamStatus: upstreamStatus, UnreadableReply: unreadable, TokenNotRenewed: tokenNotRenewed}
	if resp == nil || cutOff {
		clientErr.Fault = fault
	}

	return clientErr, statusCode
}

// rateLimitFromRetryAfter turns a Retry-After header (RFC 9110 10.2.3: a
// number of seconds or an HTTP date) into the budget a refused action
// reports, so the refusal can say when to try again. Only ResetsAt is known,
// since Forgejo reports no budget of its own. Nil when the header is absent
// or isn't either form.
func rateLimitFromRetryAfter(header string, now time.Time) *dashboard.RateLimit {
	header = strings.TrimSpace(header)
	if header == "" {
		return nil
	}
	if seconds, err := strconv.Atoi(header); err == nil {
		if seconds < 0 {
			return nil
		}

		return &dashboard.RateLimit{ResetsAt: now.Add(time.Duration(seconds) * time.Second)}
	}
	if at, err := http.ParseTime(header); err == nil {
		return &dashboard.RateLimit{ResetsAt: at}
	}

	return nil
}

// forgeErrorKind classifies an HTTP status code from a response that was
// actually received — callers pass ForgeErrorUnreachable directly when
// there was no response at all, since there's no status code to read.
func forgeErrorKind(statusCode int) dashboard.ForgeErrorKind {
	switch statusCode {
	case http.StatusUnauthorized, http.StatusForbidden:
		return dashboard.ForgeErrorUnauthorized
	case http.StatusNotFound:
		return dashboard.ForgeErrorNotFound
	case http.StatusTooManyRequests:
		return dashboard.ForgeErrorRateLimited
	// MethodNotAllowed is what Gitea/Forgejo's own merge endpoint returns
	// for a PR that isn't currently mergeable; Conflict covers the same
	// case on any endpoint that uses the more conventional status.
	case http.StatusMethodNotAllowed, http.StatusConflict:
		return dashboard.ForgeErrorConflict
	default:
		return dashboard.ForgeErrorUnknown
	}
}

// branchToDelete names the head branch of a merged pull request, or says why
// it must be left alone: it is on a fork, or is the default branch. A pull
// request with no head branch is a failure.
func branchToDelete(pr *gitea.PullRequest, owner, name string) (string, *dashboard.BranchDeletion) {
	if pr.Head == nil || pr.Head.Repository == nil || pr.Head.Repository.FullName != owner+"/"+name {
		return "", &dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipFork}
	}
	branch := pr.Head.Ref
	if branch == "" {
		return "", &dashboard.BranchDeletion{Outcome: dashboard.BranchDeleteFailed}
	}
	if pr.Base != nil && pr.Base.Repository != nil && branch == pr.Base.Repository.DefaultBranch {
		return "", &dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipDefaultBranch}
	}

	return branch, nil
}

// branchUseSkip reports whether an open pull request in the repo has branch as
// its head or its base: a stacked pull request that targets it, or a second
// one raised from it. Forgejo can't filter the list by branch, so it reads
// every open pull request and compares. A fork's branch of the same name
// isn't this one. Nil means nothing uses it. A list that fails is a failed
// deletion, so a branch that can't be checked is left alone.
func (c *Client) branchUseSkip(ctx context.Context, owner, name, branch string) *dashboard.BranchDeletion {
	path := fmt.Sprintf("/repos/%s/%s/pulls", owner, name)
	opt := gitea.ListPullRequestsOptions{State: gitea.StateOpen, PageSize: pageLimit}
	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.sdk.ListRepoPullRequests(owner, name, opt)
		if err != nil {
			slog.Warn("listing the pull requests that use the branch failed", "repo", owner+"/"+name, "branch", branch, "error", c.forgejoError(ctx, http.MethodGet, path, resp, err))

			return &dashboard.BranchDeletion{Outcome: dashboard.BranchDeleteFailed}
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, p := range batch {
			targets := p.Base != nil && p.Base.Ref == branch
			raisedFrom := p.Head != nil && p.Head.Ref == branch && p.Head.Repository != nil && strings.EqualFold(p.Head.Repository.FullName, owner+"/"+name)
			if targets || raisedFrom {
				return &dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipInUse}
			}
		}
		if resp.NextPage == 0 {
			return nil
		}
		opt.Page = resp.NextPage
	}
}

// DeletePullRequestBranch implements dashboard.PullRequestBranchDeleter. It
// deletes the head branch of a merged pull request, unless that branch is on
// a fork, is the default branch, is protected or is still the head or base of
// another open pull request. A branch Forgejo has already removed counts as
// deleted. Every problem is a reported outcome, never an error: the merge is
// done either way.
func (c *Client) DeletePullRequestBranch(ctx context.Context, owner, name string, number int) dashboard.BranchDeletion {
	c = c.withContext(ctx)
	failed := dashboard.BranchDeletion{Outcome: dashboard.BranchDeleteFailed}

	prPath := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", prPath)
	pr, resp, err := c.sdk.GetPullRequest(owner, name, int64(number))
	if err != nil {
		slog.Warn("reading the pull request before deleting its branch failed", "repo", owner+"/"+name, "number", number, "error", c.forgejoError(ctx, http.MethodGet, prPath, resp, err))

		return failed
	}
	c.recordRequest(ctx, http.MethodGet, prPath, resp.StatusCode, requestlog.OutcomeSuccess)
	branch, skip := branchToDelete(pr, owner, name)
	if skip != nil {
		return *skip
	}

	if skip := c.branchUseSkip(ctx, owner, name, branch); skip != nil {
		return *skip
	}

	branchPath := fmt.Sprintf("/repos/%s/%s/branches/%s", owner, name, branch)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", branchPath)
	found, resp, err := c.sdk.GetRepoBranch(owner, name, branch)
	switch {
	case resp != nil && resp.StatusCode == http.StatusNotFound:
		c.recordRequest(ctx, http.MethodGet, branchPath, resp.StatusCode, requestlog.OutcomeSuccess)

		return dashboard.BranchDeletion{Outcome: dashboard.BranchDeleted}
	case err != nil:
		slog.Warn("reading the branch before deleting it failed", "repo", owner+"/"+name, "branch", branch, "error", c.forgejoError(ctx, http.MethodGet, branchPath, resp, err))

		return failed
	}
	c.recordRequest(ctx, http.MethodGet, branchPath, resp.StatusCode, requestlog.OutcomeSuccess)
	if found.Protected {
		return dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipProtected}
	}

	return c.removeBranch(ctx, owner, name, branch)
}

// removeBranch deletes a branch that has passed every check. A branch already
// gone counts as deleted.
func (c *Client) removeBranch(ctx context.Context, owner, name, branch string) dashboard.BranchDeletion {
	failed := dashboard.BranchDeletion{Outcome: dashboard.BranchDeleteFailed}
	branchPath := fmt.Sprintf("/repos/%s/%s/branches/%s", owner, name, branch)
	slog.Debug("forgejo request", "method", http.MethodDelete, "url", branchPath)
	// The SDK reports any status but 204 as false with no error.
	removed, resp, err := c.sdk.DeleteRepoBranch(owner, name, branch)
	switch {
	case resp != nil && resp.StatusCode == http.StatusNotFound:
		// Gone between the lookup and the delete: the outcome we wanted.
		return dashboard.BranchDeletion{Outcome: dashboard.BranchDeleted}
	case err == nil && !removed:
		slog.Warn("deleting the merged branch was refused", "repo", owner+"/"+name, "branch", branch, "status", resp.StatusCode)
		c.recordRequest(ctx, http.MethodDelete, branchPath, resp.StatusCode, string(dashboard.ForgeErrorUnknown))

		return failed
	case err != nil:
		slog.Warn("deleting the merged branch failed", "repo", owner+"/"+name, "branch", branch, "error", c.forgejoError(ctx, http.MethodDelete, branchPath, resp, err))

		return failed
	}
	c.recordRequest(ctx, http.MethodDelete, branchPath, resp.StatusCode, requestlog.OutcomeSuccess)

	return dashboard.BranchDeletion{Outcome: dashboard.BranchDeleted}
}

// MergePullRequest implements dashboard.PullRequestMerger: merges
// owner/name#number using the repo's own configured default merge style.
// Unlike GitHub, Forgejo's merge API has no "use the repo default"
// sentinel — MergePullRequestOption.Style is a required field on the
// wire — so this looks the repo's DefaultMergeStyle up first rather than
// hardcoding one style for every repo regardless of its own settings.
func (c *Client) MergePullRequest(ctx context.Context, owner, name string, number int, expectedHeadSHA string) error {
	c = c.withContext(ctx)

	repoPath := fmt.Sprintf("/repos/%s/%s", owner, name)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", repoPath)
	repo, resp, err := c.sdk.GetRepo(owner, name)
	if err != nil {
		return c.forgejoError(ctx, http.MethodGet, repoPath, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, repoPath, resp.StatusCode, requestlog.OutcomeSuccess)
	style := repo.DefaultMergeStyle
	if style == "" {
		style = gitea.MergeStyleMerge
	}

	mergePath := fmt.Sprintf("/repos/%s/%s/pulls/%d/merge", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodPost, "url", mergePath)
	mergeBody, err := json.Marshal(gitea.MergePullRequestOption{Style: style, HeadCommitId: expectedHeadSHA})
	if err != nil {
		return fmt.Errorf("forgejo: encode merge option: %w", err)
	}
	// Via rawRequest, not the SDK's own MergePullRequest — that's built
	// on getStatusCode, which discards the response body on any
	// non-2xx status. rawRequest reads it, so a rejected merge (a real
	// conflict, or the empty-commit case above) reports Forgejo's own
	// reason instead of a bare status code.
	if _, resp, err := c.rawRequest(ctx, http.MethodPost, mergePath, bytes.NewReader(mergeBody)); err != nil {
		if c.headMovedSince(ctx, owner, name, number, expectedHeadSHA) {
			// Not remembered as a conflict: it says nothing about the new head.
			return fmt.Errorf("%w: %w", dashboard.ErrHeadMoved, c.forgejoError(ctx, http.MethodPost, mergePath, resp, err))
		}
		c.rememberConflict(owner, name, number, err)
		mergeErr := c.forgejoError(ctx, http.MethodPost, mergePath, resp, err)
		if resp != nil && resp.StatusCode == http.StatusInternalServerError && c.nothingToMerge(ctx, owner, name, number) {
			return fmt.Errorf("%w: %w", dashboard.ErrNothingToMerge, mergeErr)
		}

		return mergeErr
	}

	return nil
}

// headMovedSince says whether the head is no longer expected. Forgejo answers
// 409 for that and for other conflicts alike, so the head itself is read. A
// failed read leaves the forge's own reason standing.
func (c *Client) headMovedSince(ctx context.Context, owner, name string, number int, expected string) bool {
	if expected == "" {
		return false
	}
	pr, resp, err := c.sdk.GetPullRequest(owner, name, int64(number))
	if err != nil || pr.Head == nil {
		warnUnreadable(ctx, fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number), resp, err)

		return false
	}

	return dashboard.HeadMoved(expected, pr.Head.Sha)
}

// ReadPullRequestState implements dashboard.PullRequestStateReader via
// Forgejo's "Get a pull request". It reports merged, state and a single
// mergeable verdict, with no mergeable_state to say why a PR isn't
// mergeable. Gitea computes that flag from the merge check alone: false for
// a conflict, but also while the check is still running or has errored, and
// it ignores branch protection altogether. So an open, non-draft PR with a
// false flag is reported as ConflictUnconfirmed, and one with an empty diff
// (which Gitea also marks unmergeable) as Blocked. A missing review or
// check isn't visible here: the merge refusal's own text names it.
func (c *Client) ReadPullRequestState(ctx context.Context, owner, name string, number int) (dashboard.PullRequestState, error) {
	c = c.withContext(ctx)

	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
	pr, resp, err := c.sdk.GetPullRequest(owner, name, int64(number))
	if err != nil {
		return dashboard.PullRequestState{}, c.forgejoError(ctx, http.MethodGet, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)

	closed := pr.State == gitea.StateClosed
	unmergeable := !closed && !pr.HasMerged && !pr.Mergeable

	st := dashboard.PullRequestState{
		Merged:              pr.HasMerged,
		Closed:              closed,
		Draft:               !closed && pr.Draft,
		ConflictUnconfirmed: unmergeable && !isEmpty(pr),
		Blocked:             unmergeable && isEmpty(pr),
	}
	if st.Merged {
		st.MergedAt = pr.Merged
		if pr.MergedBy != nil {
			st.MergedBy = pr.MergedBy.UserName
		}
	}

	return st, nil
}

// ClosePullRequest implements dashboard.PullRequestCloser: closes
// owner/name#number without merging it. EditPullRequest goes through the
// SDK's own getParsedResponse, not the getStatusCode MergePullRequest and
// UpdateBranch are stuck with (see forgejoError's own callers above for
// why that matters) — Forgejo's real rejection reason, if any, reaches
// the caller here without needing rawRequest.
func (c *Client) ClosePullRequest(ctx context.Context, owner, name string, number int) error {
	c = c.withContext(ctx)

	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodPatch, "url", path)
	closed := gitea.StateClosed
	_, resp, err := c.sdk.EditPullRequest(owner, name, int64(number), gitea.EditPullRequestOption{State: &closed})
	if err != nil {
		return c.forgejoError(ctx, http.MethodPatch, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodPatch, path, resp.StatusCode, requestlog.OutcomeSuccess)

	return nil
}

// ReopenPullRequest implements dashboard.PullRequestReopener: puts a closed
// owner/name#number back to open through the same edit call
// ClosePullRequest uses.
func (c *Client) ReopenPullRequest(ctx context.Context, owner, name string, number int) error {
	c = c.withContext(ctx)

	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodPatch, "url", path)
	open := gitea.StateOpen
	_, resp, err := c.sdk.EditPullRequest(owner, name, int64(number), gitea.EditPullRequestOption{State: &open})
	if err != nil {
		return c.forgejoError(ctx, http.MethodPatch, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodPatch, path, resp.StatusCode, requestlog.OutcomeSuccess)

	return nil
}

// UpdateBranch implements dashboard.BranchUpdater: merges owner/name#number's
// base branch into its head branch, bringing it up to date. Forgejo's SDK
// call is synchronous — accepted is always false here — unlike GitHub's
// async equivalent.
func (c *Client) UpdateBranch(ctx context.Context, owner, name string, number int) (bool, error) {
	c = c.withContext(ctx)
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d/update", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodPost, "url", path)
	// Via rawRequest, not the SDK's own UpdatePullRequest — see
	// MergePullRequest's own comment on why: same getStatusCode gap,
	// same lost-reason symptom.
	if _, resp, err := c.rawRequest(ctx, http.MethodPost, path, nil); err != nil {
		c.rememberConflict(owner, name, number, err)

		return false, namingConflict(c.forgejoError(ctx, http.MethodPost, path, resp, err), err)
	}

	return false, nil
}

// AddLabel implements dashboard.PullRequestLabeler: adds label to
// owner/name#number — Renovate's own rebase/retry trigger on this forge.
// Forgejo's AddIssueLabels takes label IDs, not names (unlike GitHub's
// equivalent), so this looks the repo's own labels up first to resolve
// label to its ID. A repo with no label by that name fails informatively
// rather than silently doing nothing — Renovate doesn't create the label
// itself, the repo owner (or Renovate's own onboarding) does.
func (c *Client) AddLabel(ctx context.Context, owner, name string, number int, label string) error {
	c = c.withContext(ctx)

	labelsPath := fmt.Sprintf("/repos/%s/%s/labels", owner, name)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", labelsPath)
	labels, resp, err := c.sdk.ListRepoLabels(owner, name, gitea.ListLabelsOptions{})
	if err != nil {
		return dashboard.NotSent(c.forgejoError(ctx, http.MethodGet, labelsPath, resp, err))
	}
	c.recordRequest(ctx, http.MethodGet, labelsPath, resp.StatusCode, requestlog.OutcomeSuccess)

	var id int64
	found := false
	for _, l := range labels {
		if l.Name == label {
			id = l.ID
			found = true

			break
		}
	}
	if !found {
		wrapped := fmt.Errorf("forgejo: no label %q on %s/%s — create it on the repo first: %w", label, owner, name, errLabelMissing)

		return dashboard.NotSent(&dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: wrapped})
	}

	addPath := fmt.Sprintf("/repos/%s/%s/issues/%d/labels", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodPost, "url", addPath)
	_, addResp, err := c.sdk.AddIssueLabels(owner, name, int64(number), gitea.IssueLabelsOption{Labels: []int64{id}})
	if err != nil {
		return c.forgejoError(ctx, http.MethodPost, addPath, addResp, err)
	}
	c.recordRequest(ctx, http.MethodPost, addPath, addResp.StatusCode, requestlog.OutcomeSuccess)

	return nil
}

// mergeMethod names the merge style MergePullRequest will send for a repo, and
// nothing for a style this build doesn't know or a repo that reports none.
func mergeMethod(style gitea.MergeStyle) dashboard.MergeMethod {
	switch method := dashboard.MergeMethod(style); method {
	case dashboard.MergeMethodMerge, dashboard.MergeMethodSquash, dashboard.MergeMethodRebase,
		dashboard.MergeMethodRebaseMerge, dashboard.MergeMethodFastForwardOnly:
		return method
	default:
		return ""
	}
}

func repoRef(r *gitea.Repository) dashboard.RepoRef {
	owner := ""
	if r.Owner != nil {
		owner = r.Owner.UserName
	}

	return dashboard.RepoRef{
		FullName: r.FullName,
		Owner:    owner,
		Name:     r.Name,
		URL:      r.HTMLURL,
		// avatar_url is empty for a repository that never set one, so empty
		// means no logo. The owner's avatar is a different field and is not
		// a fallback.
		LogoURL:           repoLogoURL(r.AvatarURL),
		Visibility:        repoVisibility(r),
		Stars:             r.Stars,
		Forks:             r.Forks,
		CanManageWebhooks: r.Permissions != nil && r.Permissions.Admin,
		DefaultBranch:     r.DefaultBranch,
		MergeMethod:       mergeMethod(r.DefaultMergeStyle),
		// MergePullRequest doesn't send delete_branch_after_merge, and
		// Forgejo's API merge deletes the branch only when that is sent. The
		// repo's default_delete_branch_after_merge only prefills its web form.
		MergeDeletesBranch: new(false),
	}
}

// repoVisibility maps Forgejo's private and internal flags onto one value.
// It never yields "unset": Forgejo sends the flags on every repository, so a
// repo that sets neither is public. A server too old to send "internal" has
// no such repos, and reads as public the same way.
func repoVisibility(r *gitea.Repository) dashboard.Visibility {
	switch {
	case r.Private:
		return dashboard.VisibilityPrivate
	case r.Internal:
		return dashboard.VisibilityInternal
	default:
		return dashboard.VisibilityPublic
	}
}

// repoLogoURL is the repository's own avatar as its logo: the forge's URL
// passed through unchanged, and only when it is an absolute https one. The
// page loads nothing else, so a relative, http or script URL is no logo.
func repoLogoURL(avatarURL string) string {
	u, err := url.Parse(avatarURL)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" {
		return ""
	}

	return avatarURL
}

func hasPushAccess(r *gitea.Repository) bool {
	return r.Permissions != nil && r.Permissions.Push
}

// partialList is the answer to a failed page of a repository list: after the
// first, the repos read so far go with the error.
func partialList(repos []dashboard.RepoRef, page int, err error) ([]dashboard.RepoRef, error) {
	if page <= 1 {
		return nil, err
	}

	return repos, &dashboard.PartialListError{Err: err}
}

// ListRepos returns every repository the token can push to, across
// every page.
func (c *Client) ListRepos(ctx context.Context) ([]dashboard.RepoRef, error) {
	c = c.withContext(ctx)
	var repos []dashboard.RepoRef
	opt := gitea.ListReposOptions{PageSize: pageLimit}

	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", "/user/repos")
		batch, resp, err := c.sdk.ListMyRepos(opt)
		if err != nil {
			return partialList(repos, opt.Page, c.forgejoError(ctx, http.MethodGet, "/user/repos", resp, err))
		}
		c.recordRequest(ctx, http.MethodGet, "/user/repos", resp.StatusCode, requestlog.OutcomeSuccess)
		for _, r := range batch {
			if !hasPushAccess(r) || r.Archived || r.Fork || r.Mirror {
				continue
			}
			repos = append(repos, repoRef(r))
		}
		if resp.NextPage == 0 {
			break
		}
		opt.Page = resp.NextPage
	}

	return repos, nil
}

func toLabels(labels []*gitea.Label) []dashboard.Label {
	out := make([]dashboard.Label, 0, len(labels))
	for _, l := range labels {
		out = append(out, dashboard.Label{Name: l.Name, Color: l.Color})
	}

	return out
}

func posterAvatarURL(u *gitea.User) string {
	if u == nil {
		return ""
	}

	return u.AvatarURL
}

func posterLogin(u *gitea.User) string {
	if u == nil {
		return ""
	}

	return u.UserName
}

// mergeStatus is mergeStatusOf with the Checking window applied: a pull
// request mergeStatusOf can't confirm stays Checking for conflictWindow, then
// is Conflicting.
func (c *Client) mergeStatus(owner, name string, p *gitea.PullRequest) conflictVerdict {
	status := mergeStatusOf(p)
	if status != dashboard.MergeChecking {
		return conflictVerdict{Status: status}
	}

	return c.conflicts.status(conflictKey(owner, name, p))
}

// mergeStatusOf maps Forgejo's mergeable flag to a merge status. False can
// be a conflict only when the base has also moved past the merge base
// (isBehind), but a pull request being rechecked after a base push looks the
// same, so that case is MergeChecking: the flag alone can't confirm a
// conflict. Client.mergeStatus turns it into MergeConflicting once the flag
// has stayed false past conflictWindow (#3304). Forgejo computes the flag via a
// background queue that can lag or stick stale (go-gitea/gitea#22578,
// #25849), so false on a pull request that hasn't fallen behind stays
// MergeBlocked, only that something is stopping the merge.
func mergeStatusOf(p *gitea.PullRequest) dashboard.MergeStatus {
	switch {
	case p.Mergeable:
		return dashboard.MergeMergeable
	case isBehind(p):
		return dashboard.MergeChecking
	default:
		return dashboard.MergeBlocked
	}
}

// isBehind reports whether p's base branch has moved since p's own
// merge-base was computed — Base.Sha is refetched live on every request
// (confirmed against a real instance: it changed after pushing a new
// commit to the base branch), while MergeBase stays fixed at the original
// common ancestor, so the two diverging is exactly "behind." Deliberately
// not read from p.Mergeable: that field didn't flip to false in the same
// experiment, so it's not a reliable signal for this on its own.
func isBehind(p *gitea.PullRequest) bool {
	if p.Base == nil || p.Base.Sha == "" || p.MergeBase == "" {
		return false
	}

	return p.Base.Sha != p.MergeBase
}

// rawMerge is what Forgejo said about p's mergeability, as MergeRaw words it:
// the mergeable flag as it came, and whether the base moved past the merge
// base, the one fact the flag alone can't confirm a conflict from.
func rawMerge(p *gitea.PullRequest) dashboard.MergeRaw {
	state := "base_unmoved"
	if isBehind(p) {
		state = "base_moved"
	}

	return dashboard.MergeRaw{Mergeability: strconv.FormatBool(p.Mergeable), MergeState: state}
}

// isEmpty reports whether p's diff against its base is empty — nil on any
// of the three (an instance old enough not to report them, per dashboard
// .PullRequest.Empty's own doc comment) reads as false, not empty, so this
// never claims a diff is empty when it genuinely doesn't know.
func isEmpty(p *gitea.PullRequest) bool {
	if p.Additions == nil || p.Deletions == nil || p.ChangedFiles == nil {
		return false
	}

	return *p.Additions == 0 && *p.Deletions == 0 && *p.ChangedFiles == 0
}

// reviewState resolves p's review state. The requested-reviewer count is
// free on the PR object, but approvals and changes requested need one
// reviews call (GET /repos/{owner}/{repo}/pulls/{index}/reviews), so that
// call is made only for non-draft PRs and cached against updated_at: a
// steady-state refresh costs no extra requests, and each changed PR costs
// one. A failed call returns nil (unknown) rather than guessing "none".
func (c *Client) reviewState(ctx context.Context, owner, name string, p *gitea.PullRequest) (*dashboard.ReviewState, int) {
	if p.Draft {
		return nil, 0
	}
	var updated time.Time
	if p.Updated != nil {
		updated = *p.Updated
	}
	key := reviewKey(owner, name, p.Index)

	c.reviewsMu.Lock()
	hit, ok := c.reviews[key]
	c.reviewsMu.Unlock()
	if ok && hit.updatedAt.Equal(updated) {
		return hit.state, hit.comments
	}

	reviews, err := c.listReviews(ctx, owner, name, p.Index)
	if err != nil {
		slog.Debug("forgejo reviews unavailable", "repo", owner+"/"+name, "pr", p.Index, "err", err)

		return nil, 0
	}

	approvals, changes := countLatestReviews(reviews)
	comments := codeComments(reviews)
	requested := len(p.RequestedReviewers) + len(p.RequestedReviewersTeams)
	state := &dashboard.ReviewState{
		Decision:           dashboard.DeriveReviewDecision(approvals, changes, requested),
		Approvals:          approvals,
		RequestedReviewers: requested,
	}

	c.reviewsMu.Lock()
	c.reviews[key] = cachedReview{updatedAt: updated, state: state, comments: comments}
	c.reviewsMu.Unlock()

	return state, comments
}

// codeComments adds up the review comments on lines of code across reviews.
func codeComments(reviews []*gitea.PullReview) int {
	var comments int
	for _, r := range reviews {
		comments += r.CodeCommentsCount
	}

	return comments
}

// countLatestReviews counts approvals and change requests, taking each
// reviewer's latest opinionated, non-dismissed review and nothing earlier.
func countLatestReviews(reviews []*gitea.PullReview) (approvals, changes int) {
	sort.SliceStable(reviews, func(i, j int) bool { return reviews[i].Submitted.Before(reviews[j].Submitted) })
	latest := map[string]gitea.ReviewStateType{}
	for _, r := range reviews {
		if r.Dismissed || (r.State != gitea.ReviewStateApproved && r.State != gitea.ReviewStateRequestChanges) {
			continue
		}
		who := ""
		switch {
		case r.Reviewer != nil:
			who = "u:" + r.Reviewer.UserName
		case r.ReviewerTeam != nil:
			who = "t:" + r.ReviewerTeam.Name
		}
		latest[who] = r.State
	}
	for _, st := range latest {
		if st == gitea.ReviewStateApproved {
			approvals++
		} else {
			changes++
		}
	}

	return approvals, changes
}

func reviewKey(owner, name string, index int64) string {
	return fmt.Sprintf("%s/%s#%d", owner, name, index)
}

// pruneReviews drops the cached review state of owner/name's PRs that are no
// longer open, so the cache stays bounded by the open PRs rather than
// growing with every PR that ever closed. open holds the review keys the
// latest complete listing returned.
func (c *Client) pruneReviews(owner, name string, open map[string]struct{}) {
	prefix := fmt.Sprintf("%s/%s#", owner, name)

	c.reviewsMu.Lock()
	defer c.reviewsMu.Unlock()
	for key := range c.reviews {
		if _, ok := open[key]; !ok && strings.HasPrefix(key, prefix) {
			delete(c.reviews, key)
		}
	}
}

// listReviews pages through one PR's reviews.
func (c *Client) listReviews(ctx context.Context, owner, name string, index int64) ([]*gitea.PullReview, error) {
	c = c.withContext(ctx)
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d/reviews", owner, name, index)
	opt := gitea.ListPullReviewsOptions{PageSize: pageLimit}
	var all []*gitea.PullReview
	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.sdk.ListPullReviews(owner, name, index, opt)
		if err != nil {
			return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		all = append(all, batch...)
		if resp.NextPage == 0 {
			return all, nil
		}
		opt.Page = resp.NextPage
	}
}

// toPullRequest maps one Forgejo pull request, resolving its CI and its
// review state.
//
// A held pull request (#6484) is mapped from the list alone: no reviews, checks,
// runs or jobs are read, and the facts those reads give are the ones the last
// snapshot had, if it had any.
func (c *Client) toPullRequest(ctx context.Context, owner, name, repo string, p *gitea.PullRequest) dashboard.PullRequest {
	sha := ""
	if p.Head != nil {
		sha = p.Head.Sha
	}
	prev, held := dashboard.HeldPullRequest(ctx, dashboard.ForgeForgejo, repo, int(p.Index))
	ci, review, reviewComments := c.readFacts(ctx, owner, name, p, held)
	var created, updated time.Time
	if p.Created != nil {
		created = *p.Created
	}
	if p.Updated != nil {
		updated = *p.Updated
	}

	verdict := c.mergeStatus(owner, name, p)
	row := dashboard.PullRequest{
		Forge:                   dashboard.ForgeForgejo,
		Repo:                    repo,
		Number:                  int(p.Index),
		Title:                   p.Title,
		Milestone:               toPullRequestMilestone(p.Milestone),
		URL:                     p.HTMLURL,
		Author:                  posterLogin(p.Poster),
		AuthorAvatarURL:         posterAvatarURL(p.Poster),
		Draft:                   p.Draft,
		Labels:                  toLabels(p.Labels),
		CreatedAt:               created,
		UpdatedAt:               updated,
		CI:                      ci.state,
		Checks:                  ci.checks,
		ChecksIncomplete:        ci.incomplete,
		RunAwaitingApproval:     dashboard.ApprovalWaitNotWaiting,
		PendingChecks:           ci.pending,
		LatestStatusID:          ci.latestStatusID,
		MergeStatus:             verdict.Status,
		MergeRaw:                rawMerge(p),
		ConflictConfirmed:       verdict.Confirmed,
		ConflictFiles:           verdict.Files,
		Behind:                  isBehind(p),
		HeadSHA:                 sha,
		BaseBranch:              branchRef(p.Base),
		BaseSHA:                 branchTip(p.Base),
		HeadBranch:              branchRef(p.Head),
		RenovateRebaseRequested: dashboard.RebaseCheckboxOf(p.Body) == dashboard.RebaseCheckboxTicked,
		CrossRepository:         p.Head != nil && p.Base != nil && p.Head.RepoID != p.Base.RepoID,
		RequestedReviewerLogins: requestedLogins(p),
		ClosesIssues:            dashboard.ClosingIssueRefs(p.Body, repo, c.instanceURL),
		MentionsIssues:          dashboard.MentionedIssueRefs(dashboard.ForgeForgejo, p.Title, p.Body, repo, int(p.Index), c.instanceURL),
		RefsIssues:              dashboard.ReferencedIssueRefs(dashboard.ForgeForgejo, p.Title, p.Body, repo, int(p.Index), c.instanceURL),
		Empty:                   isEmpty(p),
		// The pull request JSON has no auto-merge field, so this is nil
		// (unknown) here and ListOpenPullRequests fills it from the issue
		// timeline (applyScheduledMerges).
		AutoMergeEnabled: nil,
		Review:           review,
		// Forgejo reports no resolved state on a review comment without a call
		// per review, so unresolvedThreads stays nil (#1335).
		ReviewComments: reviewComments,
		// The pull request JSON already carries the conversation count (#1953).
		ConversationComments: p.Comments,
	}
	if held {
		keepReadFacts(&row, prev)
	}

	return row
}

// readFacts reads the checks and the review of p, unless it is held: then it
// reads nothing and answers no checks and no review.
func (c *Client) readFacts(ctx context.Context, owner, name string, p *gitea.PullRequest, held bool) (ciReading, *dashboard.ReviewState, int) {
	if held {
		return ciReading{state: dashboard.CINone}, nil, 0
	}
	sha := ""
	if p.Head != nil {
		sha = p.Head.Sha
	}
	ci, err := c.ciStatus(ctx, owner, name, sha, branchRef(p.Base))
	if err != nil {
		ci = ciReading{state: dashboard.CINone}
	}
	review, comments := c.reviewState(ctx, owner, name, p)

	return ci, review, comments
}

// keepReadFacts gives row the facts a held pull request's reads would have
// set, as the last snapshot had them (#6484). With no earlier row it keeps
// what the list gave and nothing more.
func keepReadFacts(row *dashboard.PullRequest, prev *dashboard.PullRequest) {
	if prev == nil {
		return
	}
	row.CI, row.Checks, row.ChecksIncomplete = prev.CI, prev.Checks, prev.ChecksIncomplete
	row.PendingChecks, row.LatestStatusID = prev.PendingChecks, prev.LatestStatusID
	row.RunAwaitingApproval = prev.RunAwaitingApproval
	row.Review, row.ReviewComments = prev.Review, prev.ReviewComments
	row.CommentCount, row.LastCommentAt, row.LastCommentBy = prev.CommentCount, prev.LastCommentAt, prev.LastCommentBy
	row.AutoMergeEnabled, row.AutoMergeHeldBy = prev.AutoMergeEnabled, prev.AutoMergeHeldBy
}

// ListOpenPullRequests returns every open pull request against repo, with
// CI already resolved. repo is owner-qualified ("alrayyes/tempus-fugit").
func (c *Client) ListOpenPullRequests(ctx context.Context, owner, name, repo string) ([]dashboard.PullRequest, error) {
	c = c.withContext(ctx)
	var prs []dashboard.PullRequest
	path := fmt.Sprintf("/repos/%s/%s/pulls", owner, name)
	opt := gitea.ListPullRequestsOptions{State: gitea.StateOpen, PageSize: pageLimit}
	open := map[string]struct{}{}
	unconfirmed := map[string]struct{}{}

	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.sdk.ListRepoPullRequests(owner, name, opt)
		if err != nil {
			return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, p := range batch {
			// Pages are read by number, so a pull request opened meanwhile
			// can push one onto the next page as well (#5225).
			if _, repeat := open[reviewKey(owner, name, p.Index)]; repeat {
				continue
			}
			open[reviewKey(owner, name, p.Index)] = struct{}{}
			if mergeStatusOf(p) == dashboard.MergeChecking {
				unconfirmed[conflictKey(owner, name, p)] = struct{}{}
			}
			prs = append(prs, c.toPullRequest(ctx, owner, name, repo, p))
		}
		if resp.NextPage == 0 {
			break
		}
		opt.Page = resp.NextPage
	}
	c.pruneReviews(owner, name, open)
	c.pruneLastComments("pr", owner, name, open)
	c.pruneSchedules(owner, name, open)
	c.conflicts.prune(owner, name, unconfirmed)
	c.applyScheduledMerges(ctx, owner, name, prs)
	c.annotateUpToDateRule(ctx, owner, name, prs)
	c.annotateLastComments(ctx, owner, name, prs)

	return prs, nil
}

// ListOpenIssues returns every open issue against repo. Forgejo's issues
// endpoint takes type=issues to exclude pull requests server-side, unlike
// GitHub's equivalent — no client-side filtering needed here.
func (c *Client) ListOpenIssues(ctx context.Context, owner, name, repo string) ([]dashboard.Issue, error) {
	c = c.withContext(ctx)
	var issues []dashboard.Issue
	path := fmt.Sprintf("/repos/%s/%s/issues", owner, name)
	opt := gitea.ListIssueOption{State: gitea.StateOpen, Type: gitea.IssueTypeIssue, PageSize: pageLimit}
	seen := map[int64]struct{}{}
	budget := c.comments.take(owner, name)
	dependencyBudget := dependencyReadBudget

	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.sdk.ListRepoIssues(owner, name, opt)
		if err != nil {
			return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, i := range batch {
			// An issue opened between two page reads can show on both (#5225).
			if _, repeat := seen[i.Index]; repeat {
				continue
			}
			seen[i.Index] = struct{}{}
			tail := c.lastCommentTail(ctx, "issue", owner, name, i.Index, i.Updated, i.Comments, &budget)
			issues = append(issues, dashboard.Issue{
				Forge:           dashboard.ForgeForgejo,
				Repo:            repo,
				Number:          int(i.Index),
				Title:           i.Title,
				URL:             i.HTMLURL,
				Author:          posterLogin(i.Poster),
				AuthorAvatarURL: posterAvatarURL(i.Poster),
				Labels:          toLabels(i.Labels),
				CreatedAt:       i.Created,
				UpdatedAt:       i.Updated,
				Milestone:       toMilestone(i.Milestone, i.HTMLURL),
				DueOn:           dashboard.DueDate(i.Deadline),
				BlockedBy:       c.issueBlockedBy(ctx, owner, name, i.Index, i.Updated, &dependencyBudget),
				CommentCount:    tail.count,
				LastCommentAt:   tail.at,
				LastCommentBy:   tail.by,
			})
		}
		if resp.NextPage == 0 {
			break
		}
		opt.Page = resp.NextPage
	}
	open := openIssueKeys(owner, name, seen)
	c.pruneLastComments("issue", owner, name, open)
	c.dependencies.prune(owner, name, open)
	c.issueMilestoneCounts(ctx, owner, name, issues)

	return issues, nil
}

// closedIssueCount is a milestone's closed issues, pull requests left out, as
// of the forge's own closed count (pull requests included) being raw.
type closedIssueCount struct{ raw, issues int }

// issueMilestoneCounts gives each milestone the counts of issues only: the
// forge's own include pull requests. The open ones are counted from the
// listing, which holds every open issue. The closed ones are a one item page's
// total, read again only when the forge's own closed count has moved.
func (c *Client) issueMilestoneCounts(ctx context.Context, owner, name string, issues []dashboard.Issue) {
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
			total = c.closedIssues(ctx, owner, name, m, m.ClosedCount)
			closed[m.Number] = total
		}
		counted := *m
		counted.OpenCount, counted.ClosedCount = open[m.Number], total
		issues[idx].Milestone = &counted
	}
}

// closedIssues is a milestone's closed issue count. A read that fails is a
// warning, not a failed poll: the last count stays, or the forge's own (pull
// requests included) when none was ever read.
func (c *Client) closedIssues(ctx context.Context, owner, name string, m *dashboard.Milestone, raw int) int {
	id := m.Number
	key := fmt.Sprintf("%s/%s#%d", owner, name, id)
	if kept, ok := c.milestoneClosed.Load(key); ok && kept.(closedIssueCount).raw == raw {
		return kept.(closedIssueCount).issues
	}
	total, err := c.countIssues(ctx, owner, name, milestoneFilter(id, m.Title), dashboard.MilestoneIssuesClosed)
	if err != nil {
		slog.Warn("counting a milestone's closed issues failed; keeping the previous count",
			"repo", owner+"/"+name, "milestone", id, "error", err)
		if kept, ok := c.milestoneClosed.Load(key); ok {
			return kept.(closedIssueCount).issues
		}

		return raw
	}
	c.milestoneClosed.Store(key, closedIssueCount{raw: raw, issues: total})

	return total
}

// toPullRequestMilestone numbers a milestone by its id, as toMilestone does.
func toPullRequestMilestone(m *gitea.Milestone) *dashboard.PullRequestMilestone {
	if m == nil {
		return nil
	}

	return &dashboard.PullRequestMilestone{Number: int(m.ID), Title: m.Title, OpenCount: &m.OpenIssues, ClosedCount: &m.ClosedIssues}
}

// toMilestone maps an issue's milestone. Forgejo sends no address for one, so
// it is built from the issue's: the repository's page, then the ID.
func toMilestone(m *gitea.Milestone, issueURL string) *dashboard.Milestone {
	if m == nil {
		return nil
	}
	var page string
	if repo, _, found := strings.CutLast(issueURL, "/issues/"); found {
		page = fmt.Sprintf("%s/milestone/%d", repo, m.ID)
	}

	return &dashboard.Milestone{
		Number:      int(m.ID),
		Title:       m.Title,
		State:       dashboard.MilestoneState(m.State),
		DueOn:       dashboard.DueDate(m.Deadline),
		OpenCount:   m.OpenIssues,
		ClosedCount: m.ClosedIssues,
		URL:         page,
	}
}

// ciStatus resolves the combined commit status for sha, which Forgejo
// updates for both external CI and its own Actions runs.
//
// incomplete is true while a run that is still going has jobs the counts
// leave out (#4253).
func (c *Client) ciStatus(ctx context.Context, owner, name, sha, base string) (ciReading, error) {
	if sha == "" {
		return ciReading{state: dashboard.CINone}, nil
	}
	c = c.withContext(ctx)
	ctx = withJobPagesMemo(ctx)

	combined, whole, err := c.combinedStatus(ctx, owner, name, sha)
	if err != nil {
		return ciReading{state: dashboard.CINone}, err
	}

	counts := checkCountsOf(combined.Statuses)
	if !whole {
		// Some of the statuses were not read: a count of the rest would undercount.
		counts = dashboard.CheckCounts{}
	}
	state := statusFromCombinedState(combined.State)
	maybeCancelled := counts.Failed > 0 && hasJobTarget(combined.Statuses)
	// Every row reads its commit's runs, not only one with a pending or failed
	// status: the jobs still queued in a running run have no status yet, so a
	// row of finished statuses can hide them (#4252).
	incomplete := false
	runs, haveRuns := c.commitRuns(ctx, owner, name, sha)
	if haveRuns && maybeCancelled {
		state, counts = c.excuseCancelled(ctx, owner, name, runs, combined.Statuses, state, counts)
	}
	if haveRuns {
		var replaced replacement
		if whole {
			replaced = replacementOf(runs, combined.Statuses)
		}
		current := replaced.current(runs)
		counts = c.splitWaiting(ctx, owner, name, runs, combined.Statuses, counts, replaced)
		counts = c.addUnstatusedJobs(ctx, owner, name, current, combined.Statuses, counts)
		state = settledState(state, counts, combined.Statuses)
		incomplete = c.runsHaveUncountedJobs(ctx, owner, name, current, combined.Statuses)
	}
	var pending []string
	if whole {
		pending = unjobbedPending(combined.Statuses)
		var missing []string
		state, counts, missing = c.withUnreportedRequired(ctx, owner, name, base, combined.Statuses, state, counts)
		pending = append(pending, missing...)
	}

	return ciReading{state: state, checks: counts, incomplete: incomplete, pending: pending, latestStatusID: newestStatusID(combined.Statuses)}, nil
}

// ciReading is what ciStatus learned about a commit's checks.
type ciReading struct {
	state      dashboard.CIStatus
	checks     dashboard.CheckCounts
	incomplete bool
	pending    []string
	// latestStatusID is newestStatusID of the statuses read.
	latestStatusID int64
}

// newestStatusID is the highest id among statuses, or 0 for none. Forgejo adds
// a status with a new id each time a job's state changes, a rerun included.
func newestStatusID(statuses []*gitea.Status) int64 {
	var newest int64
	for _, s := range statuses {
		if s != nil {
			newest = max(newest, s.ID)
		}
	}

	return newest
}

// LatestStatusID implements dashboard.SettledCheckProber with one read of the
// commit's combined status (one more for each further page of statuses).
func (c *Client) LatestStatusID(ctx context.Context, owner, name, sha string) (int64, error) {
	combined, _, err := c.withContext(ctx).combinedStatus(ctx, owner, name, sha)
	if err != nil {
		return 0, err
	}

	return newestStatusID(combined.Statuses), nil
}

// excuseCancelled takes the failure statuses of cancelled jobs out of the
// failed count and counts them as cancelled, beside the others, so the counts
// add up to the jobs listed (#4064). When that leaves nothing failed, the
// excused jobs never ran, so a row with nothing waiting is no pass: it reads
// Cancelled (#3378).
func (c *Client) excuseCancelled(ctx context.Context, owner, name string, runs []*gitea.ActionWorkflowRun, statuses []*gitea.Status, state dashboard.CIStatus, counts dashboard.CheckCounts) (dashboard.CIStatus, dashboard.CheckCounts) {
	n := c.cancelledFailures(ctx, owner, name, runs, statuses)
	if n == 0 {
		return state, counts
	}
	counts.Failed -= n
	counts.Cancelled = n
	if counts.Failed > 0 {
		return state, counts
	}

	return stateWithoutFailures(counts, statuses), counts
}

// settledState is state once the waits are split out. A pending state that
// had only blocked jobs of failed runs behind it has nothing left to run, so
// it follows the counts, not the pending statuses. Jobs still queued with no
// status make a pass or an empty row pending (#4252).
func settledState(state dashboard.CIStatus, counts dashboard.CheckCounts, statuses []*gitea.Status) dashboard.CIStatus {
	if (state == dashboard.CISuccess || state == dashboard.CINone) && counts.Waiting > 0 {
		return dashboard.CIPending
	}
	if state == dashboard.CIPending && counts.Failed == 0 && counts.Waiting == 0 && counts.Running == 0 {
		return stateWithoutFailures(counts, statuses)
	}

	return state
}

// splitWaiting takes what the pending statuses don't wait on out of the
// waiting count: the jobs blocked in a run that failed, which are counted as
// not started so every job is in one count (#4064), and the ones running.
func (c *Client) splitWaiting(ctx context.Context, owner, name string, runs []*gitea.ActionWorkflowRun, statuses []*gitea.Status, counts dashboard.CheckCounts, replaced replacement) dashboard.CheckCounts {
	if counts.Waiting > 0 {
		blocked := min(blockedInFailedRuns(runs, statuses), counts.Waiting)
		counts.Waiting -= blocked
		counts.NotStarted += blocked
	}
	if counts.Waiting > 0 {
		counts = c.splitRunning(ctx, owner, name, runs, statuses, counts, replaced)
	}

	return counts
}

// blockedInFailedRuns counts the pending statuses of Actions jobs that sit in
// a run that has failed. A job whose needs failed is never started, and
// Forgejo leaves it blocked in the finished run and says pending for it, so it
// is no wait: nothing will run it. It takes the run's own word that it failed,
// not a failure among the counts, which cancelledFailures may already have
// excused: the pending jobs of a run that was cancelled stay waiting, the safe
// way round. A pending status that names no run, or a run the list doesn't
// hold, or one that can still start jobs, stays a wait.
func blockedInFailedRuns(runs []*gitea.ActionWorkflowRun, statuses []*gitea.Status) int {
	failed := map[int64]bool{}
	for _, r := range runs {
		if checkStateFromWorkflowStatus(r.Status) == dashboard.CheckFailure {
			failed[r.RunNumber] = true
		}
	}
	n := 0
	for _, s := range statuses {
		if run, _, ok := jobTarget(s); ok && s.State == gitea.StatusPending && failed[run] {
			n++
		}
	}

	return n
}

// commitRuns lists the Actions runs of sha. ok is false when they can't be
// read, which leaves the statuses as they were.
func (c *Client) commitRuns(ctx context.Context, owner, name, sha string) (runs []*gitea.ActionWorkflowRun, ok bool) {
	list, resp, err := c.listRunsForSHA(ctx, owner, name, strings.ToLower(sha))
	if err != nil {
		// forgejoError records the failed request; the statuses stay as they were.
		_ = c.forgejoError(ctx, http.MethodGet, fmt.Sprintf("/repos/%s/%s/actions/runs", owner, name), resp, err)
		slog.Debug("commit runs not read", "forge", dashboard.ForgeForgejo, "repo", owner+"/"+name, "error", err)

		return nil, false
	}
	if len(list.WorkflowRuns) >= pageLimit {
		slog.Debug("commit runs capped at one page", "forge", dashboard.ForgeForgejo, "repo", owner+"/"+name, "sha", sha, "runs", len(list.WorkflowRuns))
	}
	// A forge that ignores the head_sha filter answers with other commits' runs.
	return slices.DeleteFunc(list.WorkflowRuns, func(r *gitea.ActionWorkflowRun) bool { return !sameCommit(r.HeadSha, sha) }), true
}

// jobTargetRe is the target_url of an Actions job's commit status:
// /<owner>/<repo>/actions/runs/<run number>/jobs/<job index>.
var jobTargetRe = regexp.MustCompile(`/actions/runs/(\d+)/jobs/(\d+)$`)

// jobTarget is the run number and the position in the run's job list that a
// status's target_url names. ok is false for a status that isn't an Actions
// job's, such as an external CI's.
func jobTarget(s *gitea.Status) (run int64, job int, ok bool) {
	m := jobTargetRe.FindStringSubmatch(s.TargetURL)
	if m == nil {
		return 0, 0, false
	}
	run, err := strconv.ParseInt(m[1], 10, 64)
	if err != nil {
		return 0, 0, false
	}
	job, err = strconv.Atoi(m[2])

	return run, job, err == nil
}

func isFailureStatus(s *gitea.Status) bool {
	return s != nil && (s.State == gitea.StatusFailure || s.State == gitea.StatusError)
}

// hasJobTarget reports a failure status that points at an Actions job.
func hasJobTarget(statuses []*gitea.Status) bool {
	return slices.ContainsFunc(statuses, func(s *gitea.Status) bool {
		_, _, ok := jobTarget(s)

		return isFailureStatus(s) && ok
	})
}

// stateWithoutFailures is the state of counts once no check has failed. A
// warning counts as passed but still needs a look, as statusFromCombinedState
// has it. A cancelled job never ran, so with nothing waiting it keeps the rest
// from reading as a pass.
func stateWithoutFailures(counts dashboard.CheckCounts, statuses []*gitea.Status) dashboard.CIStatus {
	hasWarning := slices.ContainsFunc(statuses, func(s *gitea.Status) bool { return s != nil && s.State == gitea.StatusWarning })
	switch {
	case counts.Waiting > 0 || hasWarning:
		return dashboard.CIPending
	case counts.Cancelled > 0:
		return dashboard.CICancelled
	case counts.Passed > 0:
		return dashboard.CISuccess
	default:
		return dashboard.CINone
	}
}

// cancelledFailures counts the failure statuses that are a cancelled Actions
// job (#2846). Forgejo records a cancelled job as a failure status, but the
// pipeline panel reads the job itself and says Cancelled, and nothing broke. A
// status names its job in its target_url, by run number and position in the
// run's job list, and the job there must carry the name the status's context
// gives (the workflow's name needn't match). The jobs of each run
// a failure points at are read side by side, at most
// dashboard.DefaultMaxConcurrency at once. A run that isn't listed or whose jobs
// can't be read excuses nothing, which leaves its statuses as they were.
func (c *Client) cancelledFailures(ctx context.Context, owner, name string, runs []*gitea.ActionWorkflowRun, statuses []*gitea.Status) int {
	byNumber, pointed := failuresByRun(runs, statuses)

	var (
		mu sync.Mutex
		wg sync.WaitGroup
		n  int
	)
	sem := make(chan struct{}, dashboard.DefaultMaxConcurrency)
	for number, positions := range pointed {
		run := byNumber[number]
		wg.Go(func() {
			sem <- struct{}{}
			defer func() { <-sem }()
			cancelled, ok := c.cancelledIn(ctx, owner, name, run, positions)
			if !ok {
				return
			}
			mu.Lock()
			n += cancelled
			mu.Unlock()
		})
	}
	wg.Wait()

	return n
}

// cancelledIn counts the failure statuses of run, at positions, whose job was
// cancelled. It reads the page of jobs that holds each position and no more,
// while the job found there is the one the status names. A status whose job is
// not where it says is looked for by name in the whole list. ok is false when
// the jobs could not be read, and nothing is counted.
func (c *Client) cancelledIn(ctx context.Context, owner, name string, run *gitea.ActionWorkflowRun, refs []jobRef) (int, bool) {
	pages := map[int][]*gitea.ActionWorkflowJob{}
	var lost []jobRef
	n := 0
	for _, ref := range refs {
		page := ref.position/pageLimit + 1
		if _, read := pages[page]; !read {
			jobs, err := c.readRunJobsPage(ctx, owner, name, run.ID, run.Status, run.StartedAt, run.CompletedAt, page)
			if err != nil {
				slog.Debug("cancelled failures not read", "forge", dashboard.ForgeForgejo, "repo", owner+"/"+name, "run", run.ID, "error", err)

				return 0, false
			}
			pages[page] = jobs
		}
		cancelled, found := cancelledOnPage(pages[page], page, ref)
		if !found {
			lost = append(lost, ref)
		} else if cancelled {
			n++
		}
	}
	if len(lost) == 0 {
		return n, true
	}
	jobs, err := c.readRunJobs(ctx, owner, name, run.ID, run.Status, run.StartedAt, run.CompletedAt)
	if err != nil {
		slog.Debug("cancelled failures not read", "forge", dashboard.ForgeForgejo, "repo", owner+"/"+name, "run", run.ID, "error", err)

		return 0, false
	}

	return n + cancelledByName(jobs, lost), true
}

// cancelledOnPage settles one status from the page of jobs that holds its
// position. found is false when the answer needs more of the run: the job there
// is not the one the status names, and the page is not the whole run. A short
// first page is the whole run, so the job is looked for by name on it.
func cancelledOnPage(jobs []*gitea.ActionWorkflowJob, page int, ref jobRef) (cancelled, found bool) {
	if i := ref.position % pageLimit; i < len(jobs) && namesJob(ref.context, jobs[i].Name) {
		return checkStateFromWorkflowStatus(jobs[i].Status) == dashboard.CheckCancelled, true
	}
	if page == 1 && len(jobs) < pageLimit {
		return cancelledByName(jobs, []jobRef{ref}) == 1, true
	}

	return false, false
}

// jobRef is the job a failure status points at: its position in the run's job
// list, and the status's context without its trailing event.
type jobRef struct {
	position int
	context  string
}

// withoutEvent is a status context without its trailing " (<event>)". Only the
// last parenthesis goes: a matrix job's own name holds some.
func withoutEvent(context string) string {
	if before, _, found := strings.CutLast(context, " ("); found {
		return before
	}

	return context
}

// namesJob reports whether a status context, "<workflow> / <job> (<event>)",
// names job. The runs API doesn't give the workflow's name, which can hold " / "
// itself, so the job is looked for at the end instead of cut out of the middle.
func namesJob(context, job string) bool {
	return job != "" && strings.HasSuffix(withoutEvent(context), " / "+job)
}

// failuresByRun indexes runs by run number and groups the jobs that failure
// statuses point at by the number of the run they point into, leaving out a run
// the list doesn't hold.
func failuresByRun(runs []*gitea.ActionWorkflowRun, statuses []*gitea.Status) (map[int64]*gitea.ActionWorkflowRun, map[int64][]jobRef) {
	byNumber := map[int64]*gitea.ActionWorkflowRun{}
	for _, r := range runs {
		if r.RunNumber > 0 {
			byNumber[r.RunNumber] = r
		}
	}
	pointed := map[int64][]jobRef{}
	for _, s := range statuses {
		if run, job, ok := jobTarget(s); ok && isFailureStatus(s) && byNumber[run] != nil {
			pointed[run] = append(pointed[run], jobRef{position: job, context: s.Context})
		}
	}

	return byNumber, pointed
}

// cancelledByName counts the statuses whose context names one job of jobs, and
// that job was cancelled. A context that names no job, or two, excuses nothing:
// a cancelled sibling must never excuse a real failure.
func cancelledByName(jobs []*gitea.ActionWorkflowJob, refs []jobRef) int {
	n := 0
	for _, ref := range refs {
		var named []*gitea.ActionWorkflowJob
		for _, j := range jobs {
			if namesJob(ref.context, j.Name) {
				named = append(named, j)
			}
		}
		if len(named) == 1 && checkStateFromWorkflowStatus(named[0].Status) == dashboard.CheckCancelled {
			n++
		}
	}

	return n
}

// maxStatusPages bounds the walk through a commit's statuses, so a forge that
// keeps claiming more than it serves can't hold a poll forever.
const maxStatusPages = 20

// combinedStatus reads the commit's combined status a page at a time, through
// rawRequest because the SDK has no paging option for the call. The forge puts
// the number of statuses in all in the X-Total-Count header (total_count is only
// the length of the page), so the walk goes on until that many are read. Only
// the combined status itself is read: /statuses lists every status the commit
// ever had, and would count a rerun twice.
//
// Page 1 failing is an error. A later page failing, or the walk running out of
// pages, returns what was read with whole false, as the caller can still use its
// state but not its counts. The state is the worst of the pages' states and of
// the statuses read: a forge may work it out per page.
func (c *Client) combinedStatus(ctx context.Context, owner, name, sha string) (*gitea.CombinedStatus, bool, error) {
	var combined *gitea.CombinedStatus
	total := 0
	for page := 1; page <= maxStatusPages; page++ {
		got, pageTotal, err := c.combinedStatusPage(ctx, owner, name, sha, page)
		if err != nil {
			if page == 1 {
				return nil, false, err
			}
			slog.Debug("forgejo status page failed", "repo", owner+"/"+name, "sha", sha, "page", page, "error", err)

			return withStatusState(combined), false, nil
		}
		if combined == nil {
			combined, total = got, pageTotal
		} else {
			combined.Statuses = append(combined.Statuses, got.Statuses...)
			combined.State = worseState(combined.State, got.State)
		}
		if len(combined.Statuses) >= total || len(got.Statuses) == 0 {
			return withStatusState(combined), true, nil
		}
	}
	slog.Debug("forgejo commit has more statuses than are read", "repo", owner+"/"+name, "sha", sha, "statuses", maxStatusPages*pageLimit)

	return withStatusState(combined), false, nil
}

// combinedStatusPage reads one page of the combined status, and the number of
// statuses the forge says the commit has, or 0 when it doesn't say.
func (c *Client) combinedStatusPage(ctx context.Context, owner, name, sha string, page int) (*gitea.CombinedStatus, int, error) {
	path := fmt.Sprintf("/repos/%s/%s/commits/%s/status?page=%d&limit=%d", owner, name, sha, page, pageLimit)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
	body, resp, err := c.rawRequest(ctx, http.MethodGet, path, nil)
	if err != nil {
		return nil, 0, c.forgejoError(ctx, http.MethodGet, path, resp, err)
	}
	var got gitea.CombinedStatus
	if jsonErr := decodeRaw(ctx, path, resp, body, &got); jsonErr != nil {
		return nil, 0, fmt.Errorf("forgejo: unmarshal combined status response: %w", jsonErr)
	}
	total, _ := strconv.Atoi(resp.Header.Get("X-Total-Count"))

	return &got, total, nil
}

// withStatusState raises combined's state to the worst of its statuses, so a
// failing status on a page the forge's own state did not cover still fails it.
func withStatusState(combined *gitea.CombinedStatus) *gitea.CombinedStatus {
	for _, s := range combined.Statuses {
		if s != nil {
			combined.State = worseState(combined.State, s.State)
		}
	}

	return combined
}

// worseState is the one of two combined states that needs more attention:
// failure over pending over the rest.
func worseState(a, b gitea.StatusState) gitea.StatusState {
	rank := func(s gitea.StatusState) int {
		switch s {
		case gitea.StatusFailure, gitea.StatusError:
			return 2
		case gitea.StatusPending:
			return 1
		default:
			return 0
		}
	}
	if rank(b) > rank(a) {
		return b
	}

	return a
}

// addUnstatusedJobs adds the jobs that have no commit status yet (#4238).
// Forgejo writes a status only once a job has one to give. A pull request just
// opened has statuses for the jobs that started and none for the ones queued
// behind them, yet the pipeline dialog lists them all. Left out, the Waiting
// count would turn up only when the statuses do.
//
// Only queued and unknown jobs are added. A running job is already counted by
// splitRunning, and a finished one has its status. A status is matched to its
// job by run number and position, so only a run that some status points at is
// read, and only one listed by the same read as the statuses. Any failure to
// read the jobs keeps counts as they were.
func (c *Client) addUnstatusedJobs(ctx context.Context, owner, name string, runs []*gitea.ActionWorkflowRun, statuses []*gitea.Status, counts dashboard.CheckCounts) dashboard.CheckCounts {
	going := slices.DeleteFunc(slices.Clone(runs), func(r *gitea.ActionWorkflowRun) bool {
		return checkStateFromWorkflowStatus(r.Status) != dashboard.CheckRunning
	})
	going = withoutShadowedPushRuns(going)

	statused, named := statusedJobs(statuses)
	for _, run := range going {
		// A run no status points at is not one whose positions can be matched,
		// so its jobs are left to the statuses. With no status at all there
		// is nothing to match, and every queued job is one without a status.
		if !named[run.RunNumber] && len(statuses) > 0 {
			continue
		}
		jobs, err := c.listActionRunJobs(ctx, owner, name, run.ID)
		if err != nil {
			slog.Debug("unstatused jobs not read", "forge", dashboard.ForgeForgejo, "repo", owner+"/"+name, "run", run.ID, "error", err)

			continue
		}
		for i, j := range jobs {
			if !statused[[2]int64{run.RunNumber, int64(i)}] {
				countUnstatused(&counts, j.Status)
			}
		}
	}

	return counts
}

// countUnstatused counts a job that has no commit status by its own: a queued
// or unknown one, as a running or finished job is counted elsewhere.
func countUnstatused(counts *dashboard.CheckCounts, status string) {
	switch checkStateFromWorkflowStatus(status) {
	case dashboard.CheckQueued:
		counts.Waiting++
		if notStarted(status) {
			counts.Queued++
		}
	case dashboard.CheckUnknown:
		counts.Unknown++
	}
}

// runsHaveUncountedJobs is whether a run that is still going has jobs the
// counts leave out: it has none yet, or no status points at it, so its jobs
// are left to statuses that haven't come (#4253). The counts then are some of
// the checks, and the page says so instead of letting them look final. A run
// whose jobs can't be read says nothing. The jobs come from the memo the
// counts were worked out from, so this costs no request.
func (c *Client) runsHaveUncountedJobs(ctx context.Context, owner, name string, runs []*gitea.ActionWorkflowRun, statuses []*gitea.Status) bool {
	going := slices.DeleteFunc(slices.Clone(runs), func(r *gitea.ActionWorkflowRun) bool {
		return checkStateFromWorkflowStatus(r.Status) != dashboard.CheckRunning
	})
	going = withoutShadowedPushRuns(going)

	_, named := statusedJobs(statuses)
	for _, run := range going {
		if !named[run.RunNumber] {
			return true
		}
		jobs, err := c.listActionRunJobs(ctx, owner, name, run.ID)
		if err == nil && len(jobs) == 0 {
			return true
		}
	}

	return false
}

// statusedJobs is the (run number, position) of every job a status points at,
// and the run numbers some status points at.
func statusedJobs(statuses []*gitea.Status) (jobs map[[2]int64]bool, runs map[int64]bool) {
	jobs, runs = map[[2]int64]bool{}, map[int64]bool{}
	for _, s := range statuses {
		if run, job, ok := jobTarget(s); ok {
			jobs[[2]int64{run, int64(job)}] = true
			runs[run] = true
		}
	}

	return jobs, runs
}

// splitRunning tells the running checks from the queued ones among counts'
// pending statuses (#2357). Forgejo says pending for both, so the statuses
// can't. The commit's Actions jobs can, and only running runs are read, so
// a commit with nothing pending costs nothing extra. The running jobs move
// from waiting to running, never more than were pending, as a pending status
// can come from an external CI the jobs know nothing about. Any failure keeps
// counts as it was.
//
// The same reads say which pending checks are queued (#6297): those whose run
// has not started, and those whose job in a running run has not.
func (c *Client) splitRunning(ctx context.Context, owner, name string, runs []*gitea.ActionWorkflowRun, statuses []*gitea.Status, counts dashboard.CheckCounts, replaced replacement) dashboard.CheckCounts {
	// Only a run that is running can hold a running job: a queued or blocked
	// one has none, and a finished one is past it. This comes before the push
	// runs are dropped, so a finished pull_request run doesn't hide a push run
	// that is still going.
	going := slices.DeleteFunc(slices.Clone(runs), func(r *gitea.ActionWorkflowRun) bool {
		return checkStateFromWorkflowStatus(r.Status) != dashboard.CheckRunning || replaced.dropsRun(r)
	})
	going = withoutShadowedPushRuns(going)

	pending := pendingJobs(statuses)
	running, queued := c.countGoingJobs(ctx, owner, name, going, pending, replaced)
	running = min(running, counts.Waiting)
	counts.Running += running
	counts.Waiting -= running
	counts.Queued = min(queued+pendingInUnstartedRuns(runs, pending), counts.Waiting)

	return counts
}

// notStarted reports a run's or job's own word that nothing has started it.
// "unknown" is left out: checkStateFromWorkflowStatus lists it as queued, but
// it confirms nothing.
func notStarted(status string) bool {
	return status == "waiting" || status == "blocked"
}

// pendingJobs is the (run number, position) of every job a pending status
// points at.
func pendingJobs(statuses []*gitea.Status) map[[2]int64]bool {
	jobs := map[[2]int64]bool{}
	for _, s := range statuses {
		if s == nil || s.State != gitea.StatusPending {
			continue
		}
		if run, job, ok := jobTarget(s); ok {
			jobs[[2]int64{run, int64(job)}] = true
		}
	}

	return jobs
}

// pendingInUnstartedRuns counts the pending jobs of runs that have not started,
// which needs no read of their jobs.
func pendingInUnstartedRuns(runs []*gitea.ActionWorkflowRun, pending map[[2]int64]bool) int {
	unstarted := map[int64]bool{}
	for _, r := range runs {
		if notStarted(r.Status) {
			unstarted[r.RunNumber] = true
		}
	}
	n := 0
	for job := range pending {
		if unstarted[job[0]] {
			n++
		}
	}

	return n
}

// goingJobs is what the job list of a running run adds to the counts.
type goingJobs struct{ running, queued int }

// tallyGoingJobs counts run's running jobs, and the jobs among pending that
// have not started.
func tallyGoingJobs(run *gitea.ActionWorkflowRun, jobs []*gitea.ActionWorkflowJob, pending map[[2]int64]bool, replaced replacement) goingJobs {
	var out goingJobs
	for position, j := range jobs {
		if replaced.dropsJob(run, position) {
			continue
		}
		if checkStateFromWorkflowStatus(j.Status) == dashboard.CheckRunning {
			out.running++
		}
		if notStarted(j.Status) && pending[[2]int64{run.RunNumber, int64(position)}] {
			out.queued++
		}
	}

	return out
}

// countGoingJobs counts the running jobs of runs, and the jobs among pending
// that have not started. The runs' jobs are read
// side by side, at most dashboard.DefaultMaxConcurrency at once, so a commit with
// several running runs doesn't stretch every poll by one round trip each. A run
// whose jobs can't be read counts none.
func (c *Client) countGoingJobs(ctx context.Context, owner, name string, runs []*gitea.ActionWorkflowRun, pending map[[2]int64]bool, replaced replacement) (running, queued int) {
	perRun := make([]goingJobs, len(runs))
	sem := make(chan struct{}, dashboard.DefaultMaxConcurrency)
	var wg sync.WaitGroup
	for i, run := range runs {
		wg.Go(func() {
			sem <- struct{}{}
			defer func() { <-sem }()
			jobs, err := c.listActionRunJobs(ctx, owner, name, run.ID)
			if err != nil {
				slog.Debug("split running checks failed", "forge", dashboard.ForgeForgejo, "repo", owner+"/"+name, "run", run.ID, "error", err)

				return
			}
			perRun[i] = tallyGoingJobs(run, jobs, pending, replaced)
		})
	}
	wg.Wait()

	for _, n := range perRun {
		running += n.running
		queued += n.queued
	}

	return running, queued
}

// checkCountsOf tallies the statuses the combined-status answer already
// carries, so the counts cost no request. Forgejo says pending for a check
// that is queued or running alike, so it counts as waiting here; ciStatus
// then splits the running ones out with splitRunning. A warning counts as
// passed, the way the combined state treats it, and so does a skipped check:
// it was not needed, which is no failure and no wait. The SDK has no constant
// for that state, so it is read by its name.
func checkCountsOf(statuses []*gitea.Status) dashboard.CheckCounts {
	var out dashboard.CheckCounts
	for _, s := range statuses {
		if s == nil {
			continue
		}
		switch s.State {
		case gitea.StatusSuccess, gitea.StatusWarning:
			out.Passed++
		case "skipped":
			out.Passed++
			out.Skipped++
		case gitea.StatusPending:
			out.Waiting++
		case gitea.StatusFailure, gitea.StatusError:
			out.Failed++
		default:
			out.Unknown++
		}
	}

	return out
}

func statusFromCombinedState(state gitea.StatusState) dashboard.CIStatus {
	switch state {
	case gitea.StatusSuccess:
		return dashboard.CISuccess
	case gitea.StatusFailure, gitea.StatusError:
		return dashboard.CIFailure
	case gitea.StatusPending:
		return dashboard.CIPending
	case gitea.StatusWarning:
		// Neither a clean pass nor a hard failure (e.g. a non-blocking
		// check complained) — closer to "still needs a look" than green.
		return dashboard.CIPending
	default:
		return dashboard.CINone
	}
}

// ListChecks implements dashboard.PullRequestChecker: lists every
// individual job across every Actions run against owner/name#number's
// head commit, falling back to the legacy combined-status API's own
// per-check Statuses when this instance reports no Actions runs for that
// commit at all (Actions disabled, or an instance old enough to lack the
// /actions/runs route family — ListRepoActionRuns hits the wire for real
// rather than failing fast on a version check, since this client disables
// the SDK's version gates; see NewClient's own SetGiteaVersion("")
// comment). A real fetch error (permission, rate limit) still propagates
// instead of being swallowed into that same fallback.
func (c *Client) ListChecks(ctx context.Context, owner, name string, number int) ([]dashboard.Check, error) {
	c = c.withContext(ctx)

	prPath := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", prPath)
	pr, resp, err := c.sdk.GetPullRequest(owner, name, int64(number))
	if err != nil {
		return nil, c.forgejoError(ctx, http.MethodGet, prPath, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, prPath, resp.StatusCode, requestlog.OutcomeSuccess)
	var sha string
	if pr.Head != nil {
		sha = pr.Head.Sha
	}
	if sha == "" {
		return nil, nil
	}
	var base string
	if pr.Base != nil {
		base = pr.Base.Ref
	}
	checks, probes, err := c.listChecksForSHA(ctx, owner, name, sha)
	if err != nil {
		return nil, err
	}
	c.markRequired(ctx, owner, name, base, checks, probes)
	checks = c.withUnreportedRequiredChecks(ctx, owner, name, base, checks, probes)

	return checks, nil
}

// runJobChecks is the jobs of run that still count, each with its probe, noting
// in excerptKeys where each one's log excerpt is cached.
func runJobChecks(owner, name string, run *gitea.ActionWorkflowRun, jobs []*gitea.ActionWorkflowJob, replaced replacement, excerptKeys map[int64]excerptKey) (checks []dashboard.Check, probes []string) {
	for position, j := range jobs {
		if replaced.dropsJob(run, position) {
			continue
		}
		check := withRun(withJobTimes(dashboard.Check{
			Name:       j.Name,
			State:      checkStateFromWorkflowStatus(j.Status),
			WaitingFor: jobWaiting(j.Status, run.Status),
			URL:        j.HTMLURL,
			JobID:      j.ID,
			JobAttempt: j.RunAttempt,

			ReportedConclusion: reportedConclusion(j.Status),
			ReportedStatus:     dashboard.UnknownWord(checkStateFromWorkflowStatus(j.Status), j.Status),
		}, j), run.ID, workflowFile(run), run.DisplayTitle, run.RunNumber)
		checks = append(checks, withRunFacts(check, run.Status, run.StartedAt, run.CompletedAt))
		probes = append(probes, workflowContext(run, j.Name))
		excerptKeys[j.ID] = newExcerptKey(owner, name, j)
	}

	return checks, probes
}

// statusesAndReplaced reads the commit's statuses and what of runs they show as
// replaced. Statuses that can't be read, or only in part, replace nothing.
func (c *Client) statusesAndReplaced(ctx context.Context, owner, name, sha string, runs []*gitea.ActionWorkflowRun) ([]*gitea.Status, replacement) {
	combined, whole, err := c.combinedStatus(ctx, owner, name, sha)
	if err != nil {
		slog.Debug("forgejo statuses unreadable, only jobs are listed", "repo", owner+"/"+name, "sha", sha, "error", err)

		return nil, replacement{}
	}
	if !whole {
		return combined.Statuses, replacement{}
	}

	return combined.Statuses, replacementOf(runs, combined.Statuses)
}

// listChecksForSHA is ListChecks' per-commit half: every Actions job for
// the commit that nothing newer took over (replacement), or the legacy commit
// statuses when there are none. The
// parallel probes slice holds, per check, the longer commit-status context
// an Actions job reports under ("<workflow> / <job> (<event>)"), or ""
// for a legacy status whose name already is its context.
func (c *Client) listChecksForSHA(ctx context.Context, owner, name, sha string) ([]dashboard.Check, []string, error) {
	ctx = withJobPagesMemo(ctx)
	c = c.withContext(ctx)
	runsPath := fmt.Sprintf("/repos/%s/%s/actions/runs", owner, name)
	runs, runsResp, err := c.listRunsForSHA(ctx, owner, name, sha)
	if err != nil {
		if runsResp != nil && runsResp.StatusCode == http.StatusNotFound {
			// A real, completed request — recorded on its own rather
			// than silently absorbed into the fallback it triggers,
			// even though the app itself treats this 404 as expected
			// (an instance too old for /actions/runs) rather than an
			// error worth surfacing.
			c.recordRequest(ctx, http.MethodGet, runsPath, runsResp.StatusCode, string(dashboard.ForgeErrorNotFound))

			return c.statusChecks(ctx, owner, name, sha)
		}

		return nil, nil, c.forgejoError(ctx, http.MethodGet, runsPath, runsResp, err)
	}
	// rawRequest recorded the successful request itself.
	if len(runs.WorkflowRuns) == 0 {
		return c.statusChecks(ctx, owner, name, sha)
	}

	statuses, replaced := c.statusesAndReplaced(ctx, owner, name, sha, runs.WorkflowRuns)
	if err := c.readRanAgain(ctx, owner, name, runs.WorkflowRuns, replaced); err != nil {
		return nil, nil, err
	}

	// A run's jobs can take over from another's, so all are read first.
	listed := slices.DeleteFunc(slices.Clone(runs.WorkflowRuns), replaced.dropsRun)
	jobsOf := map[int64][]*gitea.ActionWorkflowJob{}
	for _, run := range listed {
		jobs, err := c.listActionRunJobs(ctx, owner, name, run.ID)
		if err != nil {
			return nil, nil, err
		}
		jobsOf[run.ID] = jobs
	}
	replaced.outdate(runs.WorkflowRuns, jobsOf)

	var checks []dashboard.Check
	var probes []string
	excerptKeys := map[int64]excerptKey{}
	for _, run := range listed {
		jobs := jobsOf[run.ID]
		if stand, ok := queuedRunCheck(run, jobs); ok && !replaced.runs[run.ID] {
			checks = append(checks, stand)
			probes = append(probes, "")
		}
		jobChecks, jobProbes := runJobChecks(owner, name, run, jobs, replaced, excerptKeys)
		checks = append(checks, jobChecks...)
		probes = append(probes, jobProbes...)
	}
	c.addJobTimes(ctx, owner, name, checks, excerptKeys)
	c.rememberFailedJobs(owner, name, checks, excerptKeys)
	checks, probes = withUnjobbedStatuses(statuses, checks, probes)

	return checks, probes, nil
}

// withUnjobbedStatuses adds the commit statuses that are no Actions job's own
// to the job list (#4433). The roll-up counts every status, so a pending one
// from an external CI keeps the pull request pending; a list of jobs alone
// would show it finished. A status that points at a job is that job, already
// listed.
func withUnjobbedStatuses(statuses []*gitea.Status, checks []dashboard.Check, probes []string) ([]dashboard.Check, []string) {
	for _, s := range statuses {
		if s == nil {
			continue
		}
		if _, _, isJob := jobTarget(s); isJob {
			continue
		}
		checks = append(checks, dashboard.Check{Name: s.Context, State: checkStateFromCombinedState(s.State), URL: s.TargetURL})
		probes = append(probes, "")
	}

	return checks, probes
}

// queuedRunCheck is the one check that stands in for a run still going that
// has no jobs yet (waiting, blocked, unknown), so the pipeline dialog can
// cancel it. A run with jobs shows them instead, and a finished run has
// nothing to show.
func queuedRunCheck(run *gitea.ActionWorkflowRun, jobs []*gitea.ActionWorkflowJob) (dashboard.Check, bool) {
	state := checkStateFromWorkflowStatus(run.Status)
	if len(jobs) > 0 || (state != dashboard.CheckRunning && state != dashboard.CheckQueued) {
		return dashboard.Check{}, false
	}

	stand := withRun(dashboard.Check{Name: workflowName(run), State: state, URL: run.HTMLURL}, run.ID, workflowFile(run), run.DisplayTitle, run.RunNumber)

	return withRunFacts(stand, run.Status, run.StartedAt, run.CompletedAt), true
}

// statusChecks wraps checksFromCombinedStatus for listChecksForSHA's
// three-value return.
func (c *Client) statusChecks(ctx context.Context, owner, name, sha string) ([]dashboard.Check, []string, error) {
	checks, err := c.checksFromCombinedStatus(ctx, owner, name, sha)

	return checks, nil, err
}

// checksFromCombinedStatus is ListChecks' own fallback: the legacy
// commit-status API's Statuses are real per-check entries too (context,
// state, target URL), not a second aggregate — the same shape GitHub's
// own combined-status fallback already uses for the equivalent case.
func (c *Client) checksFromCombinedStatus(ctx context.Context, owner, name, sha string) ([]dashboard.Check, error) {
	c = c.withContext(ctx)

	// Paged, as the roll-up reads it: the SDK's own call stops at the forge's
	// first page of 30 (#4433).
	combined, _, err := c.combinedStatus(ctx, owner, name, sha)
	if err != nil {
		return nil, err
	}
	checks := make([]dashboard.Check, 0, len(combined.Statuses))
	for _, s := range combined.Statuses {
		checks = append(checks, dashboard.Check{
			Name:  s.Context,
			State: checkStateFromCombinedState(s.State),
			URL:   s.TargetURL,
		})
	}

	return checks, nil
}

func checkStateFromCombinedState(state gitea.StatusState) dashboard.CheckState {
	switch state {
	case gitea.StatusSuccess:
		return dashboard.CheckSuccess
	case gitea.StatusFailure, gitea.StatusError:
		return dashboard.CheckFailure
	default: // pending, warning
		return dashboard.CheckRunning
	}
}

// checkStateFromWorkflowStatus maps one Actions job's own Status field to
// a CheckState. Gitea/Forgejo Actions runs, jobs and steps report one of
// eight statuses directly (unknown, waiting, running, success, failure,
// cancelled, skipped, blocked) rather than GitHub's separate
// status/conclusion pair, so this reads Status alone — ActionWorkflowJob's
// own Conclusion field is left unused here since its real population
// isn't confirmed against a live instance.
func checkStateFromWorkflowStatus(status string) dashboard.CheckState {
	switch status {
	case "success":
		return dashboard.CheckSuccess
	case "failure":
		return dashboard.CheckFailure
	case "cancelled":
		return dashboard.CheckCancelled
	case "skipped":
		return dashboard.CheckSkipped
	case "running":
		return dashboard.CheckRunning
	case "waiting", "blocked", "unknown": // nothing has started
		return dashboard.CheckQueued
	default:
		// A status Forgejo added later: not a wait, so not queued.
		return dashboard.CheckUnknown
	}
}

// jobWaiting says why a job nothing has started is still queued: blocked waits
// on the jobs it needs, waiting on a runner. A blocked job in a run that has
// failed never starts, so it gets no reason and keeps its plain reading
// (blockedInFailedRuns). Any other status has nothing to wait for.
func jobWaiting(jobStatus, runStatus string) dashboard.WaitingFor {
	switch jobStatus {
	case "waiting":
		return dashboard.WaitingForRunner
	case "blocked":
		if checkStateFromWorkflowStatus(runStatus) == dashboard.CheckFailure {
			return ""
		}

		return dashboard.WaitingForJobs
	default:
		return ""
	}
}

// reportedConclusion is the status Forgejo gave a finished job or run, word
// for word, as its conclusion: success, failure, cancelled or skipped. Forgejo
// has no separate conclusion, and any other status (waiting, running, blocked,
// unknown) means it has not concluded.
func reportedConclusion(status string) string {
	switch status {
	case "success", "failure", "cancelled", "skipped":
		return status
	default:
		return ""
	}
}

// listActionRunJobs lists the jobs for runID, up to maxJobPages pages, and gives
// the ones read when there are more. A caller that needs every job uses
// listWholeRunJobs. It decodes leniently rather
// than trusting the gitea SDK's own typed ListRepoActionRunJobs. A real,
// newer Forgejo instance can answer this exact endpoint with a bare JSON
// array instead of the {"total_count":N,"jobs":[...]} wrapper
// ActionWorkflowJobsResponse expects — confirmed live in the sibling
// project alrayyes/pipeline-analytics (issue #123), hit against this same
// SDK version with this same client's version gates disabled (see
// NewClient's own SetGiteaVersion("") comment), which leaves nothing to
// protect the typed call from that mismatch. Decoding both shapes here,
// via a raw request the SDK's own private HTTP plumbing isn't exported
// for, sidesteps it instead of rediscovering it against a real instance.
func (c *Client) listActionRunJobs(ctx context.Context, owner, name string, runID int64) ([]*gitea.ActionWorkflowJob, error) {
	jobs, _, err := c.walkActionRunJobs(ctx, owner, name, runID)

	return jobs, err
}

// errTooManyJobs is a run whose jobs were not all read. A caller that has to act
// on every job, such as a rerun, takes this over a partial list.
//
// It is a dashboard.RunTooLargeError so a refusal built from it says why in
// plain words under its own code, not "gave no reason".
var errTooManyJobs error = &dashboard.RunTooLargeError{Reason: "This run has more jobs than the dashboard can read, so it can't tell which failed. Rerun it on the forge."}

// errInvalidTargetURL stands in for url.Parse's error, which quotes the URL and
// so the webhook token.
var errInvalidTargetURL = errors.New("forgejo: invalid webhook target URL")

// listWholeRunJobs is listActionRunJobs for a caller that must see every job:
// a list that is not whole is errTooManyJobs, not a shorter list.
func (c *Client) listWholeRunJobs(ctx context.Context, owner, name string, runID int64) ([]*gitea.ActionWorkflowJob, error) {
	jobs, whole, err := c.walkActionRunJobs(ctx, owner, name, runID)
	if err != nil {
		return nil, err
	}
	if !whole {
		return nil, fmt.Errorf("forgejo: run %d: %w", runID, errTooManyJobs)
	}

	return jobs, nil
}

// walkActionRunJobs is listActionRunJobs that also says whether the list is
// whole. Forgejo's route lists no page or limit parameter, so an instance may
// send every job at once and answer the same list for every page. A repeat of
// more jobs than a page holds can only be that: the forge ignored the limit it
// was given, so the list it sent is the run's. A repeat of a page or less proves
// nothing, since it may be the first page of more, and a walk that ran into
// maxJobPages has not reached the end either. Those two are not whole. The jobs
// read so far are still returned: a caller that only wants the first jobs has
// them, and one that keeps the list (readRunJobs) knows not to.
func (c *Client) walkActionRunJobs(ctx context.Context, owner, name string, runID int64) ([]*gitea.ActionWorkflowJob, bool, error) {
	var all []*gitea.ActionWorkflowJob
	seen := map[int64]bool{}
	for page := 1; page <= maxJobPages; page++ {
		jobs, total, err := c.listActionRunJobsPage(ctx, owner, name, runID, page)
		if err != nil {
			return nil, false, err
		}
		var fresh int
		all, fresh = appendFresh(all, seen, jobs)
		// The page that adds nothing ends the walk: it is the last, or the forge
		// ignores the page parameter and answers the first again. With a total
		// the walk goes on past a short page, as an instance can cap the page
		// size below the one asked for; without one a short page is the last.
		if fresh == 0 {
			// An empty page is the end. A page of jobs already read is not, unless
			// it is more than a page held (see above).
			whole := len(jobs) == 0 || (total > 0 && len(all) >= total) || (len(jobs) > pageLimit && len(jobs) == len(all))

			return all, whole, nil
		}
		if (total > 0 && len(all) >= total) || (total == 0 && len(jobs) < pageLimit) {
			return all, true, nil
		}
	}

	slog.Debug("forgejo run has more jobs than are read", "run", runID, "jobs", maxJobPages*pageLimit)

	return all, false, nil
}

// appendFresh appends the jobs of a page that were not read before, and says how
// many that was.
func appendFresh(all []*gitea.ActionWorkflowJob, seen map[int64]bool, jobs []*gitea.ActionWorkflowJob) ([]*gitea.ActionWorkflowJob, int) {
	fresh := 0
	for _, j := range jobs {
		if j.ID == 0 || !seen[j.ID] {
			seen[j.ID] = true
			all = append(all, j)
			fresh++
		}
	}

	return all, fresh
}

// maxJobPages bounds the walk through a run's jobs, so a forge that keeps
// answering full pages can't hold a poll forever.
const maxJobPages = 20

// listActionRunJobsPage reads one page of a run's jobs, and the total the
// forge says the run has, or 0 when it doesn't say.
func (c *Client) listActionRunJobsPage(ctx context.Context, owner, name string, runID int64, page int) ([]*gitea.ActionWorkflowJob, int, error) {
	memo := memoFrom(ctx)
	if memo == nil {
		return c.fetchActionRunJobsPage(ctx, owner, name, runID, page)
	}
	key := jobPageKey{runID: runID, page: page}
	if hit, ok := memo.get(key); ok {
		return hit.jobs, hit.total, nil
	}
	jobs, total, err := c.fetchActionRunJobsPage(ctx, owner, name, runID, page)
	if err == nil {
		memo.put(key, jobPage{jobs: jobs, total: total})
	}

	return jobs, total, err
}

// fetchActionRunJobsPage is listActionRunJobsPage's request.
func (c *Client) fetchActionRunJobsPage(ctx context.Context, owner, name string, runID int64, page int) ([]*gitea.ActionWorkflowJob, int, error) {
	path := fmt.Sprintf("/repos/%s/%s/actions/runs/%d/jobs?page=%d&limit=%d", owner, name, runID, page, pageLimit)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
	body, resp, err := c.rawRequest(ctx, http.MethodGet, path, nil)
	if err != nil {
		return nil, 0, c.forgejoError(ctx, http.MethodGet, path, resp, err)
	}

	listed, total, err := decodeJobsPage(body)
	if err != nil {
		forgereply.Warn(ctx, dashboard.ForgeForgejo, http.MethodGet, path, resp.Response, err)

		return nil, 0, err
	}
	c.jobTimes.noteListed(owner, name, listed)

	return sdkJobs(listed), total, nil
}

// warnUnreadable is for a GET that falls back without handing its error to
// forgejoError, which warns about the rest.
func warnUnreadable(ctx context.Context, path string, resp *gitea.Response, err error) {
	if resp != nil {
		forgereply.Warn(ctx, dashboard.ForgeForgejo, http.MethodGet, path, resp.Response, err)
	}
}

// decodeRaw is json.Unmarshal of the body of a raw GET, warning about one it
// can't read. The SDK's calls get the same from forgejoError.
func decodeRaw(ctx context.Context, path string, resp *gitea.Response, body []byte, out any) error {
	err := json.Unmarshal(body, out)
	if err != nil {
		forgereply.Warn(ctx, dashboard.ForgeForgejo, http.MethodGet, path, resp.Response, err)
	}

	return err //nolint:wrapcheck // each caller says what it was reading
}

// rawRequest is a plain authenticated request against this instance,
// bypassing the gitea SDK entirely. Two different gaps in the SDK need
// this, not one: listActionRunJobs, to decode a response body the SDK's
// own typed method can't be told to accept in both shapes it's known to
// return; and MergePullRequest/UpdatePullRequest, both built on the
// SDK's private getStatusCode, which closes the response body without
// ever reading it — Forgejo's own reason for rejecting a merge or
// update (confirmed live against a real instance: "the changes on this
// branch are already on the target branch, this will be an empty
// commit") never reached a caller, surfacing as a bare "unexpected
// status: N" with nothing a person could act on. Mirrors gitea.Client's
// own doRequest (same URL shape, same "token "+token header, same
// {"message": "..."} error-body convention its own handleResponse
// decodes) rather than inventing a different one.
func (c *Client) rawRequest(ctx context.Context, method, path string, body io.Reader) ([]byte, *gitea.Response, error) {
	return c.rawRequestMax(ctx, method, path, body, 0)
}

// errResponseTooBig is a response body past the limit a caller set.
var errResponseTooBig = errors.New("forgejo: response body too big")

// tooBig records a download that went over the limit as the request it was, and
// returns the error that says so.
func (c *Client) tooBig(ctx context.Context, method, path string, resp *http.Response, maxBytes int64) error {
	c.recordRequest(ctx, method, path, resp.StatusCode, requestlog.OutcomeSuccess)

	return fmt.Errorf("%w: more than %d bytes", errResponseTooBig, maxBytes)
}

// rawRequestMax is rawRequest with a cap on the body it reads: a positive
// maxBytes turns a longer body into errResponseTooBig instead of reading it
// all into memory. Zero reads without a cap.
func (c *Client) rawRequestMax(ctx context.Context, method, path string, body io.Reader, maxBytes int64) ([]byte, *gitea.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, c.instanceURL+"/api/v1"+path, body)
	if err != nil {
		return nil, nil, fmt.Errorf("forgejo: build request: %w", err)
	}
	if c.token != "" {
		req.Header.Set("Authorization", "token "+c.token)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	httpResp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, nil, fmt.Errorf("forgejo: %s %s: %w", method, path, err)
	}
	defer func() { _ = httpResp.Body.Close() }()
	if maxBytes > 0 && httpResp.ContentLength > maxBytes && httpResp.StatusCode < 300 {
		// Said up front: don't read a body we will refuse.
		return nil, nil, c.tooBig(ctx, method, path, httpResp, maxBytes)
	}
	var src io.Reader = httpResp.Body
	if maxBytes > 0 {
		src = io.LimitReader(httpResp.Body, maxBytes+1)
	}
	respBody, err := io.ReadAll(src)
	resp := &gitea.Response{Response: httpResp}
	if err != nil {
		return nil, resp, fmt.Errorf("forgejo: read response body: %w", err)
	}
	if maxBytes > 0 && int64(len(respBody)) > maxBytes {
		if httpResp.StatusCode < 300 {
			return nil, resp, c.tooBig(ctx, method, path, httpResp, maxBytes)
		}
		respBody = respBody[:maxBytes] // a refusal's body is only read for its message
	}
	if httpResp.StatusCode >= 300 {
		return nil, resp, rawRefusal(httpResp.StatusCode, httpResp.Status, respBody)
	}
	// The success path's own recording — a failure here returns to the
	// caller, which persists its own entry via forgejoError(ctx, method,
	// path, resp, err) using this same resp/err, so recording only here
	// (not also on the two error returns above) keeps it at one entry
	// per call.
	c.recordRequest(ctx, method, path, httpResp.StatusCode, requestlog.OutcomeSuccess)

	return respBody, resp, nil
}

// rawRequestErrorMessage extracts Forgejo's own {"message": "..."}
// (the same envelope gitea.Client's own handleResponse decodes for
// every call that doesn't bypass it) and falls back to the raw,
// trimmed body when it isn't JSON at all — empty or plain text, same
// as handleResponse's own fallback.
func rawRequestErrorMessage(body []byte) string {
	var errBody struct {
		Message string `json:"message"`
	}
	if err := json.Unmarshal(body, &errBody); err == nil {
		// A JSON envelope with an empty message has nothing readable in
		// it; its other fields are just a swagger link.
		return errBody.Message
	}

	return strings.TrimSpace(string(body))
}

// workflowContext is the commit-status context Forgejo reports an Actions
// job under, as best the runs API lets us rebuild it: the workflow file's
// stem stands in for the workflow's own name (the API doesn't return the
// `name:` key), so a protection pattern naming that longer context only
// matches when the two agree.
func workflowContext(run *gitea.ActionWorkflowRun, job string) string {
	stem := strings.TrimSuffix(path.Base(run.Path), path.Ext(run.Path))

	return fmt.Sprintf("%s / %s (%s)", stem, job, run.Event)
}

// requiredPatterns is the status-check name patterns the branch's protection
// rule requires, or none when it has no rule or doesn't require checks.
func requiredPatterns(rules []*gitea.BranchProtection, base string) []*regexp.Regexp {
	var patterns []*regexp.Regexp
	if rule := protectionForBranch(rules, base); rule != nil && rule.EnableStatusCheck {
		for _, p := range rule.StatusCheckContexts {
			patterns = append(patterns, globRegexp(p, false))
		}
	}

	return patterns
}

// matchesAny reports whether s matches any of patterns.
func matchesAny(patterns []*regexp.Regexp, s string) bool {
	for _, re := range patterns {
		if re.MatchString(s) {
			return true
		}
	}

	return false
}

// markRequired sets Check.Required from the base branch's protection rule
// (enable_status_check + status_check_contexts, which are glob patterns).
// Listing protections needs admin on the repo, so a failure leaves every
// check's Required nil rather than guessing. With the list in hand, a
// branch no rule covers, or a rule without status checks, requires
// nothing. A legacy status is matched by its context. An Actions job is
// reported under a longer context than its job name that the API doesn't
// hand us in full, so it is required when a pattern matches either, and
// otherwise stays unknown: only a status check we can map is advisory.
func (c *Client) markRequired(ctx context.Context, owner, name, base string, checks []dashboard.Check, probes []string) {
	if base == "" || len(checks) == 0 {
		return
	}
	c = c.withContext(ctx)

	protPath := fmt.Sprintf("/repos/%s/%s/branch_protections", owner, name)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", protPath)
	var opt gitea.ListBranchProtectionsOptions
	opt.PageSize = pageLimit
	rules, resp, err := c.sdk.ListBranchProtections(owner, name, opt)
	if err != nil {
		warnUnreadable(ctx, protPath, resp, err)
		slog.Debug("forgejo branch protections unreadable, required stays unknown", "repo", owner+"/"+name, "branch", base, "error", err)

		return
	}
	c.recordRequest(ctx, http.MethodGet, protPath, resp.StatusCode, requestlog.OutcomeSuccess)

	patterns := requiredPatterns(rules, base)
	matches := func(s string) bool { return matchesAny(patterns, s) }
	for i := range checks {
		isJob := i < len(probes) && probes[i] != ""
		switch {
		case matches(checks[i].Name) || (isJob && matches(probes[i])):
			checks[i].Required = new(true)
		case !isJob && checks[i].RunID == 0:
			// A legacy status. A run's stand-in check has a run id and no
			// job context to match, so its requirement stays unknown.
			checks[i].Required = new(false)
		}
	}
}

// protectionForBranch picks the rule governing branch: an exact rule name
// first, then the first glob that matches (`*` within a path segment, `**`
// across them, as Forgejo's branch rules define it).
func protectionForBranch(rules []*gitea.BranchProtection, branch string) *gitea.BranchProtection {
	ruleName := func(r *gitea.BranchProtection) string {
		if r.RuleName != "" {
			return r.RuleName
		}

		return r.BranchName
	}
	for _, r := range rules {
		if ruleName(r) == branch {
			return r
		}
	}
	for _, r := range rules {
		if globRegexp(ruleName(r), true).MatchString(branch) {
			return r
		}
	}

	return nil
}

// globRegexp compiles a Forgejo glob to an anchored regexp. With
// segments, `*` stops at `/` and `**` crosses it (branch rule names);
// without, `*` matches anything (status check patterns).
func globRegexp(pattern string, segments bool) *regexp.Regexp {
	var b strings.Builder
	b.WriteString("^")
	for i := 0; i < len(pattern); i++ {
		switch ch := pattern[i]; ch {
		case '*':
			doubled := i+1 < len(pattern) && pattern[i+1] == '*'
			switch {
			case doubled:
				i++
				b.WriteString(".*")
			case segments:
				b.WriteString("[^/]*")
			default:
				b.WriteString(".*")
			}
		case '?':
			if segments {
				b.WriteString("[^/]")
			} else {
				b.WriteString(".")
			}
		default:
			b.WriteString(regexp.QuoteMeta(string(ch)))
		}
	}
	b.WriteString("$")

	return regexp.MustCompile(b.String())
}

// requestedLogins lists the logins of the users asked to review p (#695).
// The list comes with the pull request itself, so even a draft has it. Teams
// have no login and are left out. Never nil.
func requestedLogins(p *gitea.PullRequest) []string {
	logins := make([]string, 0, len(p.RequestedReviewers))
	for _, u := range p.RequestedReviewers {
		if u != nil && u.UserName != "" {
			logins = append(logins, u.UserName)
		}
	}

	return logins
}

// branchRef is a pull request branch's name, empty when the forge sent none.
func branchRef(b *gitea.PRBranchInfo) string {
	if b == nil {
		return ""
	}

	return b.Ref
}

// branchTip is the commit a pull request branch points at now, empty when the
// forge sent none.
func branchTip(b *gitea.PRBranchInfo) string {
	if b == nil {
		return ""
	}

	return b.Sha
}

// withoutShadowedPushRuns drops the push runs when a pull request run is there
// too, whatever its pull_request* event, as the default-branch code reads it.
// Both run the same workflows on the commit, and the pull request's statuses
// come from the pull request one, so reading both would count each running job
// twice. A push run alone is kept: it is all there is. The caller passes only
// runs still going, so a finished pull request run shadows nothing.
func withoutShadowedPushRuns(runs []*gitea.ActionWorkflowRun) []*gitea.ActionWorkflowRun {
	hasPullRequest := slices.ContainsFunc(runs, func(r *gitea.ActionWorkflowRun) bool { return isPullRequestEvent(r.Event) })
	if !hasPullRequest {
		return runs
	}

	return slices.DeleteFunc(slices.Clone(runs), func(r *gitea.ActionWorkflowRun) bool { return r.Event == "push" })
}

// isPullRequestEvent reports whether event is one a pull request starts, such
// as pull_request, pull_request_target or pull_request_review.
func isPullRequestEvent(event string) bool {
	return strings.HasPrefix(event, "pull_request")
}

// sameCommit reports whether two shas name one commit, ignoring case and
// letting an abbreviated sha match the full one. An empty sha matches nothing.
func sameCommit(a, b string) bool {
	a, b = strings.ToLower(a), strings.ToLower(b)
	if a == "" || b == "" {
		return false
	}

	return strings.HasPrefix(a, b) || strings.HasPrefix(b, a)
}

// rawRefusal is the error for a raw request the forge answered with a status
// of 300 or more: its own reason, or the status when it gave none. A 409 that
// names a conflict also carries the files (#3308).
func rawRefusal(code int, status string, body []byte) error {
	msg := rawRequestErrorMessage(body)
	if msg == "" {
		// Forgejo sometimes refuses with an empty reason, e.g. merging an
		// already-merged PR. Say the status, never the raw body.
		msg = status
	}
	refused := fmt.Errorf("%w: %s", errForgeRefused, msg)
	if code == http.StatusConflict {
		if files, ok := conflictFromBody(body); ok {
			return &conflictRefusal{err: refused, files: files}
		}
	}

	return refused
}
