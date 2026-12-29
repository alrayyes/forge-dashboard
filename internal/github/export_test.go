package github

import (
	"context"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/advisorycache"
)

// ExpireAdvisories ages every cached advisory answer past its TTL and retry delay.
func (c *Client) ExpireAdvisories() { c.advisories.cache.Expire() }

// ExpireRefusals ages every remembered comparison refusal past its memory.
func (c *Client) ExpireRefusals() {
	c.comparisons.Range(func(k, v any) bool {
		if held, ok := v.(comparison); ok && held.refused {
			held.refusedAt = time.Time{}
			c.comparisons.Store(k, held)
		}

		return true
	})
}

// GiveUpOnTheGrantAfter shortens the wait for an installation's token.
func (c *Client) GiveUpOnTheGrantAfter(d time.Duration) { c.installation.wait = d }

// ActAsApp marks a token Client as a GitHub App's, which is nobody's account.
func (c *Client) ActAsApp() { c.appAuthenticated = true }

// BaseURLForTest is the base URL this Client talks to.
func (c *Client) BaseURLForTest() string { return c.baseURL }

// ETagTransport is the caching transport this Client sends its REST reads
// through, so a test can send a request the Client's own methods never make.
func (c *Client) ETagTransport() http.RoundTripper { return c.etag }

// NewBackedETagTransport is NewETagTransport with a persistent backing behind
// its store, which starts empty in memory, the way a restarted process does.
func NewBackedETagTransport(base http.RoundTripper, credential string, backing ETagBacking) http.RoundTripper {
	rt := newETagTransport(base, credential)
	rt.store = newETagStore(maxETagEntries, maxETagTotalBytes)
	rt.store.backing = backing

	return rt
}

// NewETagTransport is a caching transport over base for the given credential
// label. It gets a store of its own, so no entry outlives the test that made
// it: the shared store is process-wide, and a repeated run (-count=N) would
// otherwise find the previous run's entry and send a conditional request.
func NewETagTransport(base http.RoundTripper, credential string) http.RoundTripper {
	rt := newETagTransport(base, credential)
	rt.store = newETagStore(maxETagEntries, maxETagTotalBytes)

	return rt
}

// ETagStoreBytes returns the byte total the ETag store tracks and the sum of
// the bodies it really holds. They must always be equal.
func (c *Client) ETagStoreBytes() (tracked, live int) {
	s := c.etag.store
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, el := range s.items {
		live += len(el.Value.(*etagItem).resp.body) //nolint:forcetypeassert // only etagItems are stored
	}

	return s.bytes, live
}

// ExpirePartialRequiredContexts ages every partial required-contexts entry past
// its short TTL, so a test can show what the next poll does without sleeping.
func (c *Client) ExpirePartialRequiredContexts() {
	c.requiredChecks.mu.Lock()
	defer c.requiredChecks.mu.Unlock()
	for key, entry := range c.requiredChecks.contexts {
		if !entry.answered {
			entry.fetched = entry.fetched.Add(-2 * partialContextsTTL)
			c.requiredChecks.contexts[key] = entry
		}
	}
}

// ExpireRequiredContexts ages every required-contexts entry, partial or not,
// past its TTL, so a test can show what the next poll does without sleeping.
func (c *Client) ExpireRequiredContexts() {
	c.requiredChecks.mu.Lock()
	defer c.requiredChecks.mu.Unlock()
	for key, entry := range c.requiredChecks.contexts {
		entry.fetched = entry.fetched.Add(-2 * requiredContextsTTL)
		c.requiredChecks.contexts[key] = entry
	}
}

// UseETagStoreLimits gives this Client a private ETag store with the given
// limits, so a test can reach an eviction without caching thousands of bodies.
func (c *Client) UseETagStoreLimits(maxEntries, maxBytes int) {
	c.etag.store = newETagStore(maxEntries, maxBytes)
}

// MaxETagBodyBytes is the largest body the ETag cache keeps.
const MaxETagBodyBytes = maxETagBodyBytes

// AdvisoriesRetry is how long a refused or failed alerts read waits to be asked again.
const AdvisoriesRetry = advisorycache.Retry

// AdvisoriesTTL is how long a known or settled-refused answer is reused.
const AdvisoriesTTL = advisorycache.TTL

// SetLogger gives the client its own logger in place of slog's default.
func (c *Client) SetLogger(l *slog.Logger) { c.log = l }

// AdvisoryTTLForTest is how long a repo's cached advisory answer has left.
func (c *Client) AdvisoryTTLForTest(repo string) time.Duration {
	owner, name, _ := strings.Cut(repo, "/")

	return c.advisories.cache.Remaining(c.advisoryKey(owner, name))
}

// SetLogProxyForTest replaces the proxy choice of the log blob client; call it
// before the first JobLog.
func (c *Client) SetLogProxyForTest(fn func(*http.Request) (*url.URL, error)) { c.logProxy = fn }

// LogBlobClientForTest is the shared client the log downloads use.
func (c *Client) LogBlobClientForTest() *http.Client { return c.logBlobClient() }
func DialAddressForTest(u *url.URL) string           { return dialAddress(u) }

// IssueSinceForTest is the issues since marker held for fullName, nil for none.
func (c *Client) IssueSinceForTest(fullName string) *time.Time {
	return c.issueState.sinceFor([]string{fullName})
}

// PullRequestSelections are the three GraphQL selections a pull request is
// read through: the account-wide listing, the per-repo batch and the
// single-repo/pending lookups.
func PullRequestSelections() map[string]string {
	return map[string]string{
		"account-wide": reposQuery,
		"batch":        appRepoFields,
		"lookup":       pullRequestFields,
	}
}

// ReadSuiteChecks reads the check runs of the given suites, and answers how
// many each had and which had more than the first page.
func (c *Client) ReadSuiteChecks(ctx context.Context, ids []string) (counts map[string]int, more map[string]bool) {
	counts, more = map[string]int{}, map[string]bool{}
	for id, read := range c.readSuiteChecks(ctx, ids) {
		counts[id], more[id] = len(read.nodes), read.more
	}

	return counts, more
}

// RetryDelayForTest is the jittered wait before a retry of base.
func RetryDelayForTest(base time.Duration) time.Duration { return retryDelay(base) }

// SetRetryWaitForTest replaces the timer between GraphQL retries with one that
// records each wait and returns at once.
func SetRetryWaitForTest(c *Client, record func(time.Duration)) {
	c.wait = func(d time.Duration) <-chan time.Time {
		record(d)
		done := make(chan time.Time, 1)
		done <- time.Time{}

		return done
	}
}

// SetWaitForTest replaces the timer between retries with wait, so a test can
// act at the moment the client starts waiting.
func SetWaitForTest(c *Client, wait func(time.Duration) <-chan time.Time) { c.wait = wait }

// SetRenderedBodyClockForTest makes the rendered-body cache read now instead
// of the wall clock.
func (c *Client) SetRenderedBodyClockForTest(now func() time.Time) { c.renderedBodies.now = now }

// SetRenderedBodyMaxForTest caps the client's rendered-body cache.
func (c *Client) SetRenderedBodyMaxForTest(n int) { c.renderedBodies.max = n }

// RenderedBodyCountForTest is how many entries the rendered-body cache holds.
func (c *Client) RenderedBodyCountForTest() int {
	c.renderedBodies.mu.Lock()
	defer c.renderedBodies.mu.Unlock()

	return len(c.renderedBodies.entries)
}

// MaxReportedPages is the page cap of the required-check settle step.
const MaxReportedPages = maxReportedPages

// SetClock stands now in for the clock the batch reading goes by.
func (c *Client) SetClock(now func() time.Time) { c.heavy.now = now }

// SetRequestTimeout is how long one request may take.
func (c *Client) SetRequestTimeout(d time.Duration) { c.httpClient.Timeout = d }
