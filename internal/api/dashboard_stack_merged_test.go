package api_test

import (
	"context"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// stackMergeSource is a GitHub source whose pull requests the test swaps, and
// that merges whatever it is asked to.
type stackMergeSource struct {
	mu  sync.Mutex
	prs []dashboard.PullRequest
}

func (s *stackMergeSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *stackMergeSource) Fetch(context.Context) dashboard.Result {
	s.mu.Lock()
	defer s.mu.Unlock()

	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a"}},
		PullRequests: append([]dashboard.PullRequest(nil), s.prs...),
	}
}

func (s *stackMergeSource) MergePullRequest(context.Context, string, string, int, string) error {
	return nil
}

func (s *stackMergeSource) ReadPullRequestState(context.Context, string, string, int) (dashboard.PullRequestState, error) {
	return dashboard.PullRequestState{}, nil
}

func (s *stackMergeSource) set(prs ...dashboard.PullRequest) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.prs = prs
}

func stackedRow(number int, base, head string) dashboard.PullRequest {
	return dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: number, BaseBranch: base, HeadBranch: head,
		MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess,
	}
}

// A merge made through the app counts in its stack, once the children have
// moved to the base: the response says how many merged and how many there were.
func TestDashboard_AMergeThroughTheAppCountsInItsStack(t *testing.T) {
	t.Parallel()

	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	source := &stackMergeSource{}
	source.set(stackedRow(1, "main", "a"), stackedRow(2, "a", "b"), stackedRow(3, "b", "c"))
	srv := newTestServerWithSources(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+token+".test" {
			return nil
		}

		return []dashboard.Source{source}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	put := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+token+`.test"}`, cookie)
	_ = put.Body.Close()
	require.Equal(t, http.StatusOK, put.StatusCode)
	require.Eventually(t, func() bool {
		prs, _ := fetchDashboardWith(t, srv.URL, cookie, "")["pullRequests"].([]any)

		return len(prs) == 3
	}, pollBudget, 10*time.Millisecond)

	resp := postMergePullRequest(t, srv.URL, cookie, "github", "alrayyes/a", 1)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
	source.set(stackedRow(2, "main", "b"), stackedRow(3, "b", "c"))
	refresh, err := testClient(t).Post(srv.URL+"/api/v1/dashboard/refresh", "", nil)
	require.NoError(t, err)
	_ = refresh.Body.Close()

	assert.Eventually(t, func() bool {
		for _, p := range fetchDashboardWith(t, srv.URL, cookie, "")["pullRequests"].([]any) {
			pr := p.(map[string]any)
			stack, _ := pr["stack"].(map[string]any)
			if pr["number"] == float64(3) && stack != nil && stack["merged"] == float64(1) && stack["total"] == float64(3) {
				return true
			}
		}

		return false
	}, pollBudget, 10*time.Millisecond)
}
