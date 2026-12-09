package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// gatedMergeSource holds a merge open until release is closed, so a test can
// act on the same pull request while the merge is in flight. It also counts
// the auto-merge calls that reach the forge.
type gatedMergeSource struct {
	forge      dashboard.Forge
	started    chan struct{}
	release    chan struct{}
	mergeErr   error
	panicMerge bool
	forgeCalls atomic.Int32
}

func newGatedMergeSource() *gatedMergeSource {
	return &gatedMergeSource{forge: dashboard.ForgeGitHub, started: make(chan struct{}, 1), release: make(chan struct{})}
}

func (g *gatedMergeSource) Forge() dashboard.Forge { return g.forge }

func (g *gatedMergeSource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: g.forge, Reachable: true}}
}

func (g *gatedMergeSource) MergePullRequest(_ context.Context, _, _ string, _ int, _ string) error {
	g.started <- struct{}{}
	<-g.release
	if g.panicMerge {
		panic("merge blew up")
	}

	return g.mergeErr
}

func (g *gatedMergeSource) EnableAutoMerge(_ context.Context, _, _ string, _ int) error {
	g.forgeCalls.Add(1)

	return nil
}

func (g *gatedMergeSource) DisableAutoMerge(_ context.Context, _, _ string, _ int) error {
	g.forgeCalls.Add(1)

	return nil
}

func postAutoMergeAction(t *testing.T, srvURL string, c *http.Cookie, path string, number int) *http.Response {
	t.Helper()
	body, err := json.Marshal(map[string]any{"forge": "github", "fullName": "alrayyes/tempus-fugit", "number": number})
	require.NoError(t, err)
	req, err := http.NewRequest(http.MethodPost, srvURL+path, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.AddCookie(c)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)

	return resp
}

// rawMerge posts a merge of #42 without failing the test from a goroutine. It
// returns 0 when the connection ended without an answer.
func rawMerge(t *testing.T, srvURL string, c *http.Cookie) int {
	t.Helper()
	body := `{"forge":"github","fullName":"alrayyes/tempus-fugit","number":42}`
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/v1/pull-requests/merge", strings.NewReader(body))
	if err != nil {
		return 0
	}
	req.AddCookie(c)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	if err != nil {
		return 0
	}
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode
}

// waitStarted fails the test when the forge never sees the merge.
func waitStarted(t *testing.T, src *gatedMergeSource) {
	t.Helper()
	select {
	case <-src.started:
	case <-time.After(5 * time.Second):
		t.Fatal("the merge never reached the forge")
	}
}

// startMerge starts a merge of #42 and returns once the forge has it.
func startMerge(t *testing.T, srvURL string, c *http.Cookie, src *gatedMergeSource) <-chan int {
	t.Helper()
	done := make(chan int, 1)
	go func() {
		done <- rawMerge(t, srvURL, c)
	}()
	waitStarted(t, src)

	return done
}

func TestPullRequestMergeInFlight_ArmIsRefusedWith409(t *testing.T) {
	t.Parallel()

	src := newGatedMergeSource()
	srvURL, c := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, src)
	done := startMerge(t, srvURL, c, src)

	resp := postAutoMergeAction(t, srvURL, c, "/api/v1/pull-requests/auto-merge", 42)
	defer func() { _ = resp.Body.Close() }()
	close(src.release)
	<-done

	assert.Equal(t, http.StatusConflict, resp.StatusCode)
}

func TestPullRequestMergeInFlight_ArmNeverReachesTheForge(t *testing.T) {
	t.Parallel()

	src := newGatedMergeSource()
	srvURL, c := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, src)
	done := startMerge(t, srvURL, c, src)

	resp := postAutoMergeAction(t, srvURL, c, "/api/v1/pull-requests/auto-merge", 42)
	_ = resp.Body.Close()
	close(src.release)
	<-done

	assert.Zero(t, src.forgeCalls.Load())
}

func TestPullRequestMergeInFlight_CancelIsRefusedWith409(t *testing.T) {
	t.Parallel()

	src := newGatedMergeSource()
	srvURL, c := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, src)
	done := startMerge(t, srvURL, c, src)

	resp := postAutoMergeAction(t, srvURL, c, "/api/v1/pull-requests/auto-merge/cancel", 42)
	defer func() { _ = resp.Body.Close() }()
	close(src.release)
	<-done

	assert.Equal(t, http.StatusConflict, resp.StatusCode)
}

func TestPullRequestMergeInFlight_CancelNeverReachesTheForge(t *testing.T) {
	t.Parallel()

	src := newGatedMergeSource()
	srvURL, c := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, src)
	done := startMerge(t, srvURL, c, src)

	resp := postAutoMergeAction(t, srvURL, c, "/api/v1/pull-requests/auto-merge/cancel", 42)
	_ = resp.Body.Close()
	close(src.release)
	<-done

	assert.Zero(t, src.forgeCalls.Load())
}

func TestPullRequestMergeInFlight_ASecondMergeOfTheSamePullRequestIsRefusedWith409(t *testing.T) {
	t.Parallel()

	src := newGatedMergeSource()
	srvURL, c := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, src)
	done := startMerge(t, srvURL, c, src)

	resp := postMergePullRequest(t, srvURL, c, "github", "alrayyes/tempus-fugit", 42)
	defer func() { _ = resp.Body.Close() }()
	close(src.release)
	<-done

	assert.Equal(t, http.StatusConflict, resp.StatusCode)
}

func TestPullRequestMergeInFlight_AnotherPullRequestIsNotRefused(t *testing.T) {
	t.Parallel()

	src := newGatedMergeSource()
	srvURL, c := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, src)
	done := startMerge(t, srvURL, c, src)

	resp := postAutoMergeAction(t, srvURL, c, "/api/v1/pull-requests/auto-merge", 43)
	defer func() { _ = resp.Body.Close() }()
	close(src.release)
	<-done

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
}

func TestPullRequestMergeInFlight_ArmWorksAgainOnceTheMergeFailed(t *testing.T) {
	t.Parallel()

	src := newGatedMergeSource()
	src.mergeErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: assert.AnError}
	srvURL, c := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, src)
	done := startMerge(t, srvURL, c, src)
	close(src.release)
	<-done

	resp := postAutoMergeAction(t, srvURL, c, "/api/v1/pull-requests/auto-merge", 42)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
}

func TestPullRequestMergeInFlight_ArmWorksAgainOnceTheMergeSucceeded(t *testing.T) {
	t.Parallel()

	src := newGatedMergeSource()
	srvURL, c := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, src)
	done := startMerge(t, srvURL, c, src)
	close(src.release)
	<-done

	resp := postAutoMergeAction(t, srvURL, c, "/api/v1/pull-requests/auto-merge", 42)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
}

func TestPullRequestMergeInFlight_ArmWorksAgainOnceTheMergePanicked(t *testing.T) {
	t.Parallel()

	src := newGatedMergeSource()
	src.panicMerge = true
	srvURL, c := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, src)
	done := make(chan int, 1)
	go func() {
		// The server's panic answers 500 or ends the connection; either way it's over.
		done <- rawMerge(t, srvURL, c)
	}()
	waitStarted(t, src)
	close(src.release)
	<-done

	resp := postAutoMergeAction(t, srvURL, c, "/api/v1/pull-requests/auto-merge", 42)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
}

func TestPullRequestMergeInFlight_ArmIsRefusedWhileAnotherPathHoldsTheSharedMarker(t *testing.T) {
	t.Parallel()

	merges := &dashboard.MergesInFlight{}
	srvURL, c := newTestServerWithMerges(t, dashboard.ForgeGitHub, newGatedMergeSource(), merges)
	release, ok := merges.Begin(dashboard.ForgeGitHub, "alrayyes/tempus-fugit", 42)
	require.True(t, ok)
	defer release()

	resp := postAutoMergeAction(t, srvURL, c, "/api/v1/pull-requests/auto-merge", 42)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusConflict, resp.StatusCode)
}
