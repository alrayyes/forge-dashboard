package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Each pull request lists who was asked to review it and says whether that
// includes the signed-in user (#695), by the username saved in Settings for
// that forge when no account is linked.
func TestDashboard_PullRequestsSayWhetherTheirReviewIsRequestedFromMe(t *testing.T) {
	t.Parallel()

	const secretToken = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	source := &fakeConfiguredSource{
		health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		prs: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, RequestedReviewerLogins: []string{"ryan"}},
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 2, RequestedReviewerLogins: []string{"bob"}},
		},
	}
	buildSources := func(c settingspkg.Credentials) []dashboard.Source {
		if c.GitHubToken != secretToken {
			return nil
		}

		return []dashboard.Source{source}
	}
	srv := newTestServerWithSources(t, buildSources)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubToken":"`+secretToken+`","githubUsername":"ryan"}`, cookie)
	_ = putResp.Body.Close()
	require.Equal(t, http.StatusOK, putResp.StatusCode)
	require.Eventually(t, func() bool {
		prs, _ := fetchDashboardWith(t, srv.URL, cookie, "")["pullRequests"].([]any)

		return len(prs) == 2
	}, pollBudget, 10*time.Millisecond, "the background refresh should have picked up the fixture PRs")

	snap := fetchDashboardWith(t, srv.URL, cookie, "")

	byNumber := map[float64]map[string]any{}
	for _, p := range snap["pullRequests"].([]any) {
		pr := p.(map[string]any)
		byNumber[pr["number"].(float64)] = pr
	}
	assert.Equal(t, true, byNumber[1]["reviewRequestedFromMe"])
	assert.Equal(t, false, byNumber[2]["reviewRequestedFromMe"])
	assert.Equal(t, []any{"bob"}, byNumber[2]["requestedReviewerLogins"])
}

// A linked account says who the user is, so it beats the typed username and
// needs none (#7088).
func TestDashboard_ALinkedGitHubAccountSaysWhoseReviewIsRequested(t *testing.T) {
	t.Parallel()

	for name, saved := range map[string]string{"with no username": "", "over another username": "bob"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := &fakeConfiguredSource{
				health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
				prs: []dashboard.PullRequest{
					{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, RequestedReviewerLogins: []string{"octocat"}},
					{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 2, RequestedReviewerLogins: []string{"bob"}},
				},
			}
			c := newGHConnFixtureWithSources(t, true, []dashboard.Source{source})
			c.connect(t)
			putResp := doJSON(t, http.MethodPut, c.srv.URL+"/api/v1/settings", `{"githubUsername":"`+saved+`"}`, c.cookie)
			_ = putResp.Body.Close()
			require.Equal(t, http.StatusOK, putResp.StatusCode)
			require.Eventually(t, func() bool {
				prs, _ := fetchDashboardWith(t, c.srv.URL, c.cookie, "")["pullRequests"].([]any)

				return len(prs) == 2
			}, pollBudget, 10*time.Millisecond)

			prs := fetchDashboardWith(t, c.srv.URL, c.cookie, "")["pullRequests"].([]any)

			requested := map[float64]any{}
			for _, p := range prs {
				pr := p.(map[string]any)
				requested[pr["number"].(float64)] = pr["reviewRequestedFromMe"]
			}
			assert.Equal(t, map[float64]any{1: true, 2: false}, requested)
		})
	}
}
