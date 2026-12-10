package api_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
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

func TestStatus_OnceTheDrainStarts_IsStopping_EvenWhileReads_AreStillPending(t *testing.T) {
	t.Parallel()

	var drain api.Drain
	srv := httptest.NewServer(api.NewMux(api.Deps{Version: testVersion, Drain: &drain}))
	t.Cleanup(srv.Close)

	_, before := statusOf(t, srv.URL)
	require.Equal(t, "ready", before.Phase)

	drain.Start()
	resp, after := statusOf(t, srv.URL)

	assert.Equal(t, http.StatusOK, resp.code, "a draining server still answers; the body carries the phase")
	assert.Equal(t, "no-store", resp.cacheControl)
	assert.Equal(t, api.Status{Phase: "stopping", Version: testVersion}, after)
}

func TestContract_Status(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	req, got := record(t, http.MethodGet, srv.URL+"/api/v1/status", nil)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
}
