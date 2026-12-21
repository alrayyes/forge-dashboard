package api_test

import (
	"bufio"
	"context"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	keptBranchRepo = "alrayyes/kept-branch"
	keptBranchHead = "0123456789abcdef0123456789abcdef01234567"
	keptBranchSID  = "7b1d2c3e-44aa-4e0b-9a77-0c5d3f1e8b22"
)

const watchKeptBranch = `{"streamId":"` + keptBranchSID + `","subjects":[{"kind":"main_branch","forge":"github","fullName":"` + keptBranchRepo + `"}]}`

const unwatchKeptBranch = `{"streamId":"` + keptBranchSID + `","subjects":[]}`

// keptBranchSource is a GitHub source with one tracked default branch whose
// job list reads are counted. A read after the first is a request the forge
// was spared when the count stays put.
type keptBranchSource struct {
	listed atomic.Int64
	// gate, when set, holds each read until the test closes it.
	gate chan struct{}
}

func (s *keptBranchSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *keptBranchSource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		MainBranches: []dashboard.MainBranch{{
			Forge: dashboard.ForgeGitHub, FullName: keptBranchRepo, Branch: "main",
			Status: dashboard.MainBranchPassed, Checks: dashboard.CheckCounts{Passed: 1},
			Commit: dashboard.NewMainBranchCommit("", keptBranchHead),
		}},
	}
}

func (s *keptBranchSource) ListDefaultBranchChecks(_ context.Context, _, _ string) ([]dashboard.Check, error) {
	s.listed.Add(1)
	if s.gate != nil {
		<-s.gate
	}
	required := true

	return []dashboard.Check{{
		Name: "test", State: dashboard.CheckSuccess, RunID: 11, RunAttempt: 1, JobID: 21,
		Required: &required, Excerpt: "the excerpt a delivery cannot carry",
	}}, nil
}

type keptBranchStream struct {
	t      *testing.T
	srvURL string
	cookie *http.Cookie
	source *keptBranchSource
	svc    *dashboard.Service
	events chan sseEvent
}

func openKeptBranchStream(t *testing.T) *keptBranchStream {
	t.Helper()

	return openKeptBranchStreamOver(t, &keptBranchSource{})
}

func openKeptBranchStreamOver(t *testing.T, source *keptBranchSource) *keptBranchStream {
	t.Helper()
	srvURL, cookie, svc := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Millisecond, f).Stop
	})
	require.Eventually(t, func() bool { return len(svc.Get().MainBranches) == 1 }, 2*time.Second, 5*time.Millisecond)
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream?sid="+keptBranchSID, nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })
	require.Equal(t, http.StatusOK, resp.StatusCode)
	events := make(chan sseEvent, 16)
	go readNamedEvents(bufio.NewReader(resp.Body), events)

	return &keptBranchStream{t: t, srvURL: srvURL, cookie: cookie, source: source, svc: svc, events: events}
}

// post sends body to the watch route and answers the run events it brings.
func (s *keptBranchStream) post(body string, wantEvents bool) []map[string]any {
	s.t.Helper()
	req, err := http.NewRequest(http.MethodPost, s.srvURL+"/api/v1/dashboard/stream/watch", strings.NewReader(body))
	require.NoError(s.t, err)
	req.AddCookie(s.cookie)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(s.t).Do(req)
	require.NoError(s.t, err)
	require.NoError(s.t, resp.Body.Close())
	require.Equal(s.t, http.StatusNoContent, resp.StatusCode)
	if !wantEvents {
		return nil
	}

	return (&checkFeed{events: s.events}).nextListing(s.t)
}

// reopen watches the branch, stops, and watches it again: the second watch is
// the dialog opened a second time.
func (s *keptBranchStream) reopen() []map[string]any {
	s.t.Helper()
	s.post(watchKeptBranch, true)
	s.post(unwatchKeptBranch, false)

	return s.post(watchKeptBranch, true)
}

func TestCheckStream_AMainBranchOpenedAgainWithAGoodKeptCopyReadsNoForge(t *testing.T) {
	t.Parallel()
	s := openKeptBranchStream(t)

	events := s.reopen()

	require.NotEmpty(t, events)
	got := events[0]["checks"].([]any)[0].(map[string]any)
	assert.Equal(t, "test", got["name"])
	assert.Equal(t, true, got["required"], "a kept copy keeps the fields a delivery cannot supply")
	assert.EqualValues(t, 1, s.source.listed.Load(), "the second open must not read the forge")
}

func TestCheckStream_AMainBranchOpenedAfterADeliveryForItsHeadReadsTheForge(t *testing.T) {
	t.Parallel()
	s := openKeptBranchStream(t)
	s.post(watchKeptBranch, true)
	s.post(unwatchKeptBranch, false)
	time.Sleep(2 * time.Millisecond)
	s.svc.RecordCheckDelivery(dashboard.ForgeGitHub, keptBranchRepo, keptBranchHead)

	s.post(watchKeptBranch, true)

	assert.EqualValues(t, 2, s.source.listed.Load())
}

func TestCheckStream_AMainBranchRefreshReadsTheForgeEvenWithAGoodKeptCopy(t *testing.T) {
	t.Parallel()
	s := openKeptBranchStream(t)
	s.post(watchKeptBranch, true)
	s.post(unwatchKeptBranch, false)

	s.post(strings.Replace(watchKeptBranch, `"subjects"`, `"refresh":true,"subjects"`, 1), true)

	assert.EqualValues(t, 2, s.source.listed.Load())
}

func TestCheckStream_AMainBranchWithNoKeptCopyReadsTheForge(t *testing.T) {
	t.Parallel()
	s := openKeptBranchStream(t)

	s.post(watchKeptBranch, true)

	assert.EqualValues(t, 1, s.source.listed.Load())
}
