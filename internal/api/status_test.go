package api_test

import (
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// statusOf reads GET /api/v1/status with no session, as a page that has just
// lost its connection would, and returns the response and its phase.
func statusOf(t *testing.T, url string) (statusReply, api.Status) {
	t.Helper()

	resp, err := testClient(t).Get(url + "/api/v1/status") //nolint:noctx // test against a local server
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	var got api.Status
	require.NoError(t, readJSON(resp, &got))

	return statusReply{code: resp.StatusCode, cacheControl: resp.Header.Get("Cache-Control")}, got
}

// statusReply is the part of the response a status test asserts on.
type statusReply struct {
	code         int
	cacheControl string
}

func TestStatus_NothingToRead_IsReadyWithTheVersion_WithoutSignIn_AndNotCached(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(api.NewMux(api.Deps{Version: testVersion}))
	t.Cleanup(srv.Close)

	resp, got := statusOf(t, srv.URL)

	assert.Equal(t, http.StatusOK, resp.code)
	assert.Equal(t, "no-store", resp.cacheControl)
	assert.Equal(t, api.Status{Phase: "ready", Version: testVersion}, got)
}

func TestStatus_WhileTheFirstLiveReadRuns_IsStartingThenReady(t *testing.T) {
	t.Parallel()

	src := &holdSource{release: make(chan struct{})}
	url, _, _ := firstRefreshServer(t, src)

	resp, got := statusOf(t, url)
	assert.Equal(t, http.StatusOK, resp.code)
	assert.Equal(t, "starting", got.Phase)
	assert.Equal(t, testVersion, got.Version)

	close(src.release)

	require.Eventually(t, func() bool {
		_, got := statusOf(t, url)

		return got.Phase == "ready"
	}, 5*time.Second, 20*time.Millisecond)
}

func TestStatus_AFailedFirstRead_StillEndsStarting(t *testing.T) {
	t.Parallel()

	src := &holdSource{release: make(chan struct{}), reachable: false}
	url, _, _ := firstRefreshServer(t, src)
	close(src.release)

	require.Eventually(t, func() bool {
		_, got := statusOf(t, url)

		return got.Phase == "ready"
	}, 5*time.Second, 20*time.Millisecond)
}

func noDebounce(_ time.Duration, f func()) func() bool {
	return time.AfterFunc(time.Millisecond, f).Stop
}

func TestStatus_OnceTheDrainStarts_IsStopping_EvenWhileReads_AreStillPending(t *testing.T) {
	t.Parallel()

	var drain api.Drain
	src := &holdSource{release: make(chan struct{})}
	t.Cleanup(func() { close(src.release) })
	url, _, _ := newTestServerWithDrain(t, src, noDebounce, &drain)

	resp, before := statusOf(t, url)
	require.Equal(t, "starting", before.Phase, "the first read is held open")
	require.Equal(t, http.StatusOK, resp.code)

	drain.Start()
	resp, after := statusOf(t, url)

	assert.Equal(t, http.StatusOK, resp.code, "a draining server still answers; the body carries the phase")
	assert.Equal(t, "no-store", resp.cacheControl)
	assert.Equal(t, api.Status{Phase: "stopping", Version: testVersion}, after)
}

func TestStatus_Stopping_IsReported_WithNothingToRead(t *testing.T) {
	t.Parallel()

	var drain api.Drain
	srv := httptest.NewServer(api.NewMux(api.Deps{Version: testVersion, Drain: &drain}))
	t.Cleanup(srv.Close)

	drain.Start()
	_, got := statusOf(t, srv.URL)

	assert.Equal(t, api.Status{Phase: "stopping", Version: testVersion}, got)
}

// manualClock is a clock a test moves by hand.
type manualClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *manualClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.now
}

func (c *manualClock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

// A first read that never finishes must not hold the page in "Starting up"
// for good: the phase ends when /readyz's own grace for the first refresh does.
func TestStatus_AStuckFirstRead_EndsStartingAfterTheReadinessGrace(t *testing.T) {
	t.Parallel()

	clock := &manualClock{now: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	src := &holdSource{release: make(chan struct{})}
	t.Cleanup(func() { close(src.release) })
	url, _, _ := newTestServerWithDrain(t, src, noDebounce, &api.Drain{}, func(s *dashboard.Service) {
		s.SetClock(clock.Now)
		s.SetFirstRefreshGrace(time.Minute)
	})

	_, within := statusOf(t, url)
	assert.Equal(t, "starting", within.Phase)

	clock.advance(30 * time.Second)
	_, midway := statusOf(t, url)
	assert.Equal(t, "starting", midway.Phase)

	clock.advance(31 * time.Second)
	_, past := statusOf(t, url)
	assert.Equal(t, "ready", past.Phase)
}

func TestContract_Status(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	req, got := record(t, http.MethodGet, srv.URL+"/api/v1/status", nil)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
}
