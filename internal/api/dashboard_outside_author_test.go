package api_test

import (
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A milestone's rows carry the same facts as the board's.
func TestMilestoneIssues_SaysWhoseItemsAreMine(t *testing.T) {
	t.Parallel()

	read := sampleMilestoneRead()
	read.Items[0].Forge, read.Items[0].Author = dashboard.ForgeForgejo, "octocat"
	read.Items[1].Forge, read.Items[1].Author = dashboard.ForgeForgejo, "dependabot"
	source := &fakeMilestoneSource{forge: dashboard.ForgeForgejo, read: read}
	srv, _, _, store := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source {
		return []dashboard.Source{source}
	}, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.Set(t.Context(), settingspkg.Credentials{ForgejoURL: "https://git.example.com", ForgejoAccount: "octocat"}))
	saved := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://pasted.test"}`, cookie)
	require.NoError(t, saved.Body.Close())
	require.Equal(t, http.StatusOK, saved.StatusCode)

	resp := getMilestoneIssues(t, srv.URL, cookie, "forgejo", "3", url.Values{})
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	items, ok := decodeBody(t, resp)["items"].([]any)
	require.True(t, ok)
	require.Len(t, items, 2)

	mine, _ := items[0].(map[string]any)
	assert.Equal(t, true, mine["authorIsMe"])
	assert.NotContains(t, mine, "authorIsBot")
	bots, _ := items[1].(map[string]any)
	assert.Equal(t, false, bots["authorIsMe"])
	assert.Equal(t, true, bots["authorIsBot"])
}

// The board says who wrote each row in forge facts plus whether that is the
// signed-in user; the page decides what to mark (#8048).
func TestDashboard_SaysWhoseItemsAreMine(t *testing.T) {
	t.Parallel()

	row := func(number int, author string) (dashboard.PullRequest, dashboard.Issue) {
		return dashboard.PullRequest{Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: number, Author: author},
			dashboard.Issue{Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: number, Author: author}
	}
	source := &fakeConfiguredSource{health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1}}
	for i, author := range []string{"Octocat", "someone", "renovate[bot]"} {
		pr, issue := row(i+1, author)
		source.prs = append(source.prs, pr)
		source.issues = append(source.issues, issue)
	}

	rows := func(t *testing.T, account string) map[string]map[float64]map[string]any {
		t.Helper()

		srv, _, _, store := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source {
			return []dashboard.Source{source}
		}, false, 0)
		cookie, _, _ := registerViaRealCeremony(t, srv)
		require.NoError(t, store.Set(t.Context(), settingspkg.Credentials{ForgejoURL: "https://git.example.com", ForgejoAccount: account}))
		resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://pasted.test"}`, cookie)
		require.NoError(t, resp.Body.Close())
		require.Equal(t, http.StatusOK, resp.StatusCode)
		require.Eventually(t, func() bool {
			prs, _ := fetchDashboardWith(t, srv.URL, cookie, "")["pullRequests"].([]any)

			return len(prs) == 3
		}, pollBudget, 10*time.Millisecond)

		body := fetchDashboardWith(t, srv.URL, cookie, "")
		out := map[string]map[float64]map[string]any{}
		for _, list := range []string{"pullRequests", "issues"} {
			out[list] = map[float64]map[string]any{}
			for _, raw := range body[list].([]any) {
				item := raw.(map[string]any)
				out[list][item["number"].(float64)] = item
			}
		}

		return out
	}

	t.Run("the saved username, whatever its case", func(t *testing.T) {
		t.Parallel()

		got := rows(t, "octocat")

		for _, list := range []string{"pullRequests", "issues"} {
			assert.Equal(t, true, got[list][1]["authorIsMe"], list)
			assert.Equal(t, false, got[list][2]["authorIsMe"], list)
			assert.Equal(t, true, got[list][3]["authorIsBot"], list)
			assert.NotContains(t, got[list][2], "authorIsBot", list)
		}
	})

	t.Run("nobody to compare with says nothing", func(t *testing.T) {
		t.Parallel()

		got := rows(t, "")

		for _, list := range []string{"pullRequests", "issues"} {
			assert.NotContains(t, got[list][2], "authorIsMe", list)
		}
	})
}
