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

// The board says whether the signed-in user wrote a pull request's newest
// comment, as it does for an issue's; the page decides what a wait means
// (#8177).
func TestDashboard_SaysWhetherTheNewestPullRequestCommentIsMine(t *testing.T) {
	t.Parallel()

	at := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	source := &fakeConfiguredSource{health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1}}
	for i, by := range []string{"Octocat", "someone", ""} {
		pr := dashboard.PullRequest{Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: i + 1, Title: "t", Author: "stranger", LastCommentBy: by}
		if by != "" {
			pr.LastCommentAt = &at
		}
		source.prs = append(source.prs, pr)
	}

	pulls := func(t *testing.T, account string) map[float64]map[string]any {
		t.Helper()

		srv, _, _, store := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source {
			return []dashboard.Source{source}
		}, false, 0)
		cookie, _, _ := registerViaRealCeremony(t, srv)
		require.NoError(t, store.Set(t.Context(), settingspkg.Credentials{ForgejoURL: "https://git.example.com", ForgejoAccount: account}))
		resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://pasted.test"}`, cookie)
		require.NoError(t, resp.Body.Close())
		require.Equal(t, http.StatusOK, resp.StatusCode)
		var list []any
		require.Eventually(t, func() bool {
			list, _ = fetchDashboardWith(t, srv.URL, cookie, "")["pullRequests"].([]any)

			return len(list) == 3
		}, pollBudget, 10*time.Millisecond)
		out := map[float64]map[string]any{}
		for _, raw := range list {
			item := raw.(map[string]any)
			out[item["number"].(float64)] = item
		}

		return out
	}

	t.Run("my comment, whatever its case", func(t *testing.T) {
		t.Parallel()

		assert.Equal(t, true, pulls(t, "octocat")[1]["lastCommentIsMe"])
	})

	t.Run("someone else's comment", func(t *testing.T) {
		t.Parallel()

		assert.Equal(t, false, pulls(t, "octocat")[2]["lastCommentIsMe"])
	})

	t.Run("no comment says nothing", func(t *testing.T) {
		t.Parallel()

		assert.NotContains(t, pulls(t, "octocat")[3], "lastCommentIsMe")
	})

	t.Run("nobody to compare with says nothing", func(t *testing.T) {
		t.Parallel()

		assert.NotContains(t, pulls(t, "")[2], "lastCommentIsMe")
	})
}
