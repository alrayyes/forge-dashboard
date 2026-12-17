package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"runtime"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestVersion_SignedOut_IsRefusedWithoutTheVersion(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	resp, err := testClient(t).Get(srv.URL + "/api/version")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
	assert.NotContains(t, string(body), testVersion)
	assert.NotContains(t, string(body), "apiVersion")
}

func TestVersion_WithASession_AnswersTheRunningVersion(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+"/api/version", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusOK, resp.StatusCode)

	var got api.Version
	require.NoError(t, readJSON(resp, &got))
	assert.Equal(t, testVersion, got.Version)
}

func TestVersion_WithAnAPIToken_AnswersTheRunningVersion(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+"/api/version", nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+createAPIToken(t, srv.URL, sessionCookie))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusOK, resp.StatusCode)
}

type fakeDB struct{ err error }

func (f fakeDB) PingContext(context.Context) error { return f.err }

type fakeRefresh struct{ done bool }

func (f fakeRefresh) FirstRefreshComplete() bool { return f.done }

func readyzServer(t *testing.T, db api.DatabasePinger, refresh api.FirstRefreshGate) *httptest.Server {
	t.Helper()

	srv := httptest.NewServer(api.NewMux(api.Deps{Version: testVersion, Database: db, Dashboard: refresh}))
	t.Cleanup(srv.Close)

	return srv
}

func getBody(t *testing.T, url string) (int, string) {
	t.Helper()

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, url, nil)
	require.NoError(t, err)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	b, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return resp.StatusCode, string(b)
}

func TestReadyz_DatabaseUpAndFirstRefreshDone_Answers200(t *testing.T) {
	t.Parallel()

	srv := readyzServer(t, fakeDB{}, fakeRefresh{done: true})

	code, body := getBody(t, srv.URL+"/readyz")

	assert.Equal(t, http.StatusOK, code)

	var got api.Ready
	require.NoError(t, json.Unmarshal([]byte(body), &got))
	assert.Equal(t, "ok", got.Status)
}

// The thread count is what the container's process limit counts (#902), so a
// climb shows here before the healthcheck can no longer start.
func TestReadyz_ReportsHowManyThreadsAndGoroutinesTheServiceHolds(t *testing.T) {
	t.Parallel()

	if runtime.GOOS != "linux" {
		t.Skip("the thread count is read from /proc")
	}

	srv := readyzServer(t, fakeDB{}, fakeRefresh{done: true})

	_, body := getBody(t, srv.URL+"/readyz")

	var got api.Ready
	require.NoError(t, json.Unmarshal([]byte(body), &got))
	assert.Positive(t, got.Threads)
	assert.Positive(t, got.Goroutines)
}

func TestReadyz_FirstRefreshPending_Answers503WithShortReason_HealthzStays200(t *testing.T) {
	t.Parallel()

	srv := readyzServer(t, fakeDB{}, fakeRefresh{done: false})

	code, body := getBody(t, srv.URL+"/readyz")
	assert.Equal(t, http.StatusServiceUnavailable, code)
	assert.JSONEq(t, `{"error":"first dashboard refresh not complete"}`, body)

	code, _ = getBody(t, srv.URL+"/healthz")
	assert.Equal(t, http.StatusOK, code)
}

func TestReadyz_DatabaseFailing_Answers503WithoutLeakingTheDriverError(t *testing.T) {
	t.Parallel()

	srv := readyzServer(t, fakeDB{err: errors.New("unable to open /data/secret.db: disk I/O error")}, fakeRefresh{done: true})

	code, body := getBody(t, srv.URL+"/readyz")

	assert.Equal(t, http.StatusServiceUnavailable, code)
	assert.JSONEq(t, `{"error":"database unavailable"}`, body)
	assert.NotContains(t, body, "/data")

	code, _ = getBody(t, srv.URL+"/healthz")
	assert.Equal(t, http.StatusOK, code)
}

func TestReadyz_WithNoChecksWired_Answers200(t *testing.T) {
	t.Parallel()

	srv := readyzServer(t, nil, nil)

	code, _ := getBody(t, srv.URL+"/readyz")

	assert.Equal(t, http.StatusOK, code)
}

type slowDB struct{}

func (slowDB) PingContext(ctx context.Context) error {
	<-ctx.Done()

	return fmt.Errorf("ping: %w", ctx.Err())
}

type countingDB struct{ pings atomic.Int32 }

func (c *countingDB) PingContext(context.Context) error {
	c.pings.Add(1)

	return nil
}

func TestReadyz_DatabaseDoesNotAnswer_Answers503WithinTheProbeTimeout(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(api.NewMux(api.Deps{
		Version: testVersion, Database: slowDB{}, ReadyProbeTimeout: 50 * time.Millisecond,
	}))
	t.Cleanup(srv.Close)

	start := time.Now()
	code, body := getBody(t, srv.URL+"/readyz")

	assert.Equal(t, http.StatusServiceUnavailable, code)
	assert.JSONEq(t, `{"error":"database unavailable"}`, body)
	assert.Less(t, time.Since(start), 2*time.Second)
}

func TestReadyz_RepeatedProbes_PingTheDatabaseOncePerCacheWindow(t *testing.T) {
	t.Parallel()

	db := &countingDB{}
	srv := httptest.NewServer(api.NewMux(api.Deps{
		Version: testVersion, Database: db, ReadyCacheTTL: time.Hour,
	}))
	t.Cleanup(srv.Close)

	for range 5 {
		code, _ := getBody(t, srv.URL+"/readyz")
		require.Equal(t, http.StatusOK, code)
	}

	assert.EqualValues(t, 1, db.pings.Load())
}

func TestReadyz_CacheWindowPassed_PingsAgain(t *testing.T) {
	t.Parallel()

	db := &countingDB{}
	srv := httptest.NewServer(api.NewMux(api.Deps{
		Version: testVersion, Database: db, ReadyCacheTTL: time.Nanosecond,
	}))
	t.Cleanup(srv.Close)

	_, _ = getBody(t, srv.URL+"/readyz")
	time.Sleep(time.Millisecond)
	_, _ = getBody(t, srv.URL+"/readyz")

	assert.EqualValues(t, 2, db.pings.Load())
}

func TestReadyz_Draining_Answers503AtOnceDespiteACachedPass(t *testing.T) {
	t.Parallel()

	var drain api.Drain
	srv := httptest.NewServer(api.NewMux(api.Deps{
		Version: testVersion, Database: fakeDB{}, Drain: &drain, ReadyCacheTTL: time.Hour,
	}))
	t.Cleanup(srv.Close)
	code, _ := getBody(t, srv.URL+"/readyz")
	require.Equal(t, http.StatusOK, code)

	drain.Start()
	code, body := getBody(t, srv.URL+"/readyz")

	assert.Equal(t, http.StatusServiceUnavailable, code)
	assert.JSONEq(t, `{"error":"shutting down"}`, body)
}

func TestDrain_Start_RunsTheHookOnceEvenWhenCalledTwice(t *testing.T) {
	t.Parallel()

	var drain api.Drain
	calls := 0
	drain.OnStart(func() { calls++ })

	drain.Start()
	drain.Start()

	assert.Equal(t, 1, calls)
}

func TestHealthz_Draining_StaysLive(t *testing.T) {
	t.Parallel()

	var drain api.Drain
	drain.Start()
	srv := httptest.NewServer(api.NewMux(api.Deps{Version: testVersion, Drain: &drain}))
	t.Cleanup(srv.Close)

	code, _ := getBody(t, srv.URL+"/healthz")

	assert.Equal(t, http.StatusOK, code)
}
