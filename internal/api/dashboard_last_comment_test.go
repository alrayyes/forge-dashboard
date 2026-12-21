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

// The board says who wrote an issue's newest comment and whether that is the
// signed-in user; the page decides what a wait means (#8177).
func TestDashboard_SaysWhetherTheNewestIssueCommentIsMine(t *testing.T) {
	t.Parallel()

	at := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	source := &fakeConfiguredSource{health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1}}
	for i, by := range []string{"Octocat", "someone", ""} {
		issue := dashboard.Issue{Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: i + 1, Author: "stranger", LastCommentBy: by}
		if by != "" {
			issue.LastCommentAt = &at
		}
		source.issues = append(source.issues, issue)
	}

	issues := func(t *testing.T, account string) map[float64]map[string]any {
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
			list, _ = fetchDashboardWith(t, srv.URL, cookie, "")["issues"].([]any)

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

		got := issues(t, "octocat")

		assert.Equal(t, true, got[1]["lastCommentIsMe"])
	})

	t.Run("someone else's comment", func(t *testing.T) {
		t.Parallel()

		got := issues(t, "octocat")

		assert.Equal(t, false, got[2]["lastCommentIsMe"])
	})

	t.Run("no comment says nothing", func(t *testing.T) {
		t.Parallel()

		got := issues(t, "octocat")

		assert.NotContains(t, got[3], "lastCommentIsMe")
	})

	t.Run("nobody to compare with says nothing", func(t *testing.T) {
		t.Parallel()

		got := issues(t, "")

		assert.NotContains(t, got[2], "lastCommentIsMe")
	})
}

// A milestone's rows carry the same fact as the board's.
func TestMilestoneIssues_SaysWhetherTheNewestCommentIsMine(t *testing.T) {
	t.Parallel()

	read := sampleMilestoneRead()
	read.Items[0].Forge, read.Items[0].LastCommentBy = dashboard.ForgeForgejo, "octocat"
	read.Items[1].Forge, read.Items[1].LastCommentBy = dashboard.ForgeForgejo, "someone"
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
	items, ok := decodeBody(t, resp)["items"].([]any)
	require.True(t, ok)
	require.Len(t, items, 2)

	mine, _ := items[0].(map[string]any)
	theirs, _ := items[1].(map[string]any)
	assert.Equal(t, []any{true, false}, []any{mine["lastCommentIsMe"], theirs["lastCommentIsMe"]})
}
