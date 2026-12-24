package api_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Insights draws CI status, Busiest repos, Pull request age and Issue age from
// the dashboard reply's two lists, so an ignored repo must be in neither.
func TestDashboard_TheListsInsightsDrawsFromLeaveOutAnIgnoredRepository(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{
		forge: dashboard.ForgeGitHub,
		prs: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "o/kept", Number: 1},
			{Forge: dashboard.ForgeGitHub, Repo: "o/muted", Number: 2},
		},
		issues: []dashboard.Issue{
			{Forge: dashboard.ForgeGitHub, Repo: "o/kept", Number: 3},
			{Forge: dashboard.ForgeGitHub, Repo: "o/muted", Number: 4},
		},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	stored, _ := testSettingsStores.Load(srvURL)
	require.NoError(t, stored.(*settingspkg.Store).IgnoreRepo(t.Context(), "github", "o/muted", true, true))

	reposIn := func(board map[string]any, list string) (repos []any) {
		items, _ := board[list].([]any)
		for _, it := range items {
			repos = append(repos, it.(map[string]any)["repo"])
		}

		return repos
	}
	var board map[string]any
	require.Eventually(t, func() bool {
		board = fetchDashboardWith(t, srvURL, cookie, "")

		return len(reposIn(board, "pullRequests")) > 0
	}, pollBudget, 10*time.Millisecond)

	assert.Equal(t, []any{"o/kept"}, reposIn(board, "pullRequests"))
	assert.Equal(t, []any{"o/kept"}, reposIn(board, "issues"))
}
