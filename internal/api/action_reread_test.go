package api_test

import (
	"context"
	"net/http"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const rereadRepo = "alrayyes/tempus-fugit"

// rereadSource holds a board and accepts a rerun, a cancel and a reopen. It
// records what is read afterwards, and holds a pull request read until release
// is closed, so a test can see the board while one is under way.
type rereadSource struct {
	*repoCountingSource

	prs      []dashboard.PullRequest
	branches []dashboard.MainBranch
	refusal  error
	release  chan struct{}

	mu    sync.Mutex
	asked []string

	branchReads atomic.Int64
}

func (s *rereadSource) Fetch(ctx context.Context) dashboard.Result {
	res := s.repoCountingSource.Fetch(ctx)
	res.PullRequests, res.MainBranches = s.prs, s.branches

	return res
}

func (s *rereadSource) RefreshPending(_ context.Context, refs []dashboard.PullRequestRef) (dashboard.PendingResult, error) {
	var out dashboard.PendingResult
	s.mu.Lock()
	for _, ref := range refs {
		s.asked = append(s.asked, strconv.Itoa(ref.Number))
		out.Pulls = append(out.Pulls, dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: ref.FullName, Number: ref.Number, CI: dashboard.CIPending})
	}
	s.mu.Unlock()
	<-s.release

	return out, nil
}

func (s *rereadSource) FetchMainBranch(_ context.Context, _, _, fullName string) (dashboard.MainBranch, error) {
	s.branchReads.Add(1)

	return dashboard.MainBranch{Forge: dashboard.ForgeGitHub, FullName: fullName}, nil
}

func (s *rereadSource) askedNumbers() []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	return slices.Sorted(slices.Values(s.asked))
}

func (s *rereadSource) RerunFailedChecks(context.Context, string, string, int) error {
	return s.refusal
}

func (s *rereadSource) CancelRun(context.Context, string, string, int64) error { return s.refusal }

func (s *rereadSource) ReopenPullRequest(context.Context, string, string, int) error {
	return s.refusal
}

type rereadServer struct {
	url    string
	cookie *http.Cookie
	source *rereadSource
	board  *dashboard.Service
}

func newRereadServer(t *testing.T, source *rereadSource) rereadServer {
	t.Helper()
	source.repoCountingSource = &repoCountingSource{fetchCalls: &atomic.Int64{}}
	if source.release == nil {
		source.release = make(chan struct{})
		close(source.release)
	}
	url, cookie, service := newTestServerWithService(t, source, shortDebounce)
	require.Eventually(t, service.FirstRefreshDone, pollBudget, 5*time.Millisecond)

	return rereadServer{url: url, cookie: cookie, source: source, board: service}
}

func (s rereadServer) post(t *testing.T, path, body string) int {
	t.Helper()
	resp := doJSON(t, http.MethodPost, s.url+path, body, s.cookie)
	_ = resp.Body.Close()

	return resp.StatusCode
}

func (s rereadServer) rechecking(number int) bool {
	pr, ok := s.board.FindPullRequest(dashboard.ForgeGitHub, rereadRepo, number)

	return ok && pr.Rechecking
}

func rereadPR(number int, ci dashboard.CIStatus) dashboard.PullRequest {
	return dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: rereadRepo, Number: number, CI: ci, MergeStatus: dashboard.MergeBlocked}
}

const (
	rereadRerunBody  = `{"forge":"github","fullName":"` + rereadRepo + `","number":5}`
	rereadCancelBody = `{"forge":"github","fullName":"` + rereadRepo + `","runId":77}`
	rereadReopenBody = `{"forge":"github","fullName":"` + rereadRepo + `","number":9}`
)

func TestRerunChecks_MarksThePullRequestAndReadsItAlone(t *testing.T) {
	t.Parallel()
	release := make(chan struct{})
	s := newRereadServer(t, &rereadSource{release: release, prs: []dashboard.PullRequest{rereadPR(5, dashboard.CIFailure), rereadPR(6, dashboard.CIFailure)}})

	require.Equal(t, http.StatusNoContent, s.post(t, "/api/v1/pull-requests/rerun-checks", rereadRerunBody))

	assert.True(t, s.rechecking(5), "marked before the read answers")
	assert.False(t, s.rechecking(6))
	close(release)
	require.Eventually(t, func() bool { return len(s.source.askedNumbers()) > 0 && !s.rechecking(5) }, pollBudget, 5*time.Millisecond)
	assert.Equal(t, []string{"5"}, s.source.askedNumbers())
	assert.Zero(t, s.source.repoFetchCallCount(rereadRepo))
}

func TestCancelRun_ReadsOnlyWhatShowsAsRunning(t *testing.T) {
	t.Parallel()
	running := rereadPR(6, dashboard.CIFailure)
	running.Checks = dashboard.CheckCounts{Failed: 1, Running: 1}
	s := newRereadServer(t, &rereadSource{
		prs:      []dashboard.PullRequest{rereadPR(5, dashboard.CIPending), running, rereadPR(7, dashboard.CISuccess)},
		branches: []dashboard.MainBranch{{Forge: dashboard.ForgeGitHub, FullName: rereadRepo, Checks: dashboard.CheckCounts{Running: 1}}},
	})

	require.Equal(t, http.StatusNoContent, s.post(t, "/api/v1/checks/cancel-run", rereadCancelBody))

	require.Eventually(t, func() bool { return s.source.branchReads.Load() > 0 }, pollBudget, 5*time.Millisecond)
	assert.Equal(t, []string{"5", "6"}, s.source.askedNumbers())
	assert.Zero(t, s.source.repoFetchCallCount(rereadRepo))
}

func TestCancelRun_NamingItsPullRequest_ReadsThatOneToo(t *testing.T) {
	t.Parallel()
	running := rereadPR(6, dashboard.CIFailure)
	running.Checks = dashboard.CheckCounts{Failed: 1, Running: 1}
	s := newRereadServer(t, &rereadSource{
		prs: []dashboard.PullRequest{rereadPR(5, dashboard.CIFailure), running, rereadPR(7, dashboard.CISuccess)},
	})

	body := `{"forge":"github","fullName":"` + rereadRepo + `","runId":77,"number":5}`
	require.Equal(t, http.StatusNoContent, s.post(t, "/api/v1/checks/cancel-run", body))

	require.Eventually(t, func() bool { return len(s.source.askedNumbers()) > 0 }, pollBudget, 5*time.Millisecond)
	assert.Equal(t, []string{"5", "6"}, s.source.askedNumbers())
	assert.Zero(t, s.source.repoFetchCallCount(rereadRepo))
}

func TestCancelRun_WithoutAPullRequestNumber_ReadsOnlyWhatShowsAsRunning(t *testing.T) {
	t.Parallel()
	running := rereadPR(6, dashboard.CIFailure)
	running.Checks = dashboard.CheckCounts{Failed: 1, Running: 1}
	s := newRereadServer(t, &rereadSource{
		prs: []dashboard.PullRequest{rereadPR(5, dashboard.CIFailure), running},
	})

	require.Equal(t, http.StatusNoContent, s.post(t, "/api/v1/checks/cancel-run", rereadCancelBody))

	require.Eventually(t, func() bool { return len(s.source.askedNumbers()) > 0 }, pollBudget, 5*time.Millisecond)
	assert.Equal(t, []string{"6"}, s.source.askedNumbers())
	assert.Zero(t, s.source.repoFetchCallCount(rereadRepo))
}

func TestCancelRun_NothingShownRunning_ReadsTheRepository(t *testing.T) {
	t.Parallel()
	s := newRereadServer(t, &rereadSource{prs: []dashboard.PullRequest{rereadPR(5, dashboard.CIFailure)}})

	require.Equal(t, http.StatusNoContent, s.post(t, "/api/v1/checks/cancel-run", rereadCancelBody))

	require.Eventually(t, func() bool { return s.source.repoFetchCallCount(rereadRepo) > 0 }, pollBudget, 5*time.Millisecond)
	assert.Empty(t, s.source.askedNumbers())
}

func TestReopen_ReadsTheRepositoryAndListsThePullRequestAgain(t *testing.T) {
	t.Parallel()
	s := newRereadServer(t, &rereadSource{})

	require.Equal(t, http.StatusNoContent, s.post(t, "/api/v1/pull-requests/reopen", rereadReopenBody))

	// repoCountingSource's scoped read answers with pull request 1.
	require.Eventually(t, func() bool {
		_, listed := s.board.FindPullRequest(dashboard.ForgeGitHub, rereadRepo, 1)

		return listed
	}, pollBudget, 5*time.Millisecond)
}

func TestAction_RefusedByTheForge_ReadsAndMarksNothing(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ path, body string }{
		"rerun":                          {"/api/v1/pull-requests/rerun-checks", rereadRerunBody},
		"cancel":                         {"/api/v1/checks/cancel-run", rereadCancelBody},
		"cancel naming its pull request": {"/api/v1/checks/cancel-run", `{"forge":"github","fullName":"` + rereadRepo + `","runId":77,"number":5}`},
		"reopen":                         {"/api/v1/pull-requests/reopen", rereadReopenBody},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newRereadServer(t, &rereadSource{
				refusal: &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: assert.AnError},
				prs:     []dashboard.PullRequest{rereadPR(5, dashboard.CIFailure)},
			})

			require.Equal(t, http.StatusForbidden, s.post(t, tc.path, tc.body))

			assert.False(t, s.rechecking(5))
			// The debounce is a millisecond here.
			assert.Never(t, func() bool {
				return len(s.source.askedNumbers()) > 0 || s.source.repoFetchCallCount(rereadRepo) > 0
			}, 100*time.Millisecond, 10*time.Millisecond)
		})
	}
}
