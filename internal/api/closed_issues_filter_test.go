package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// closedServer is a server whose ledger holds one closed issue per title,
// each in the repo it is keyed by, and the store its settings live in.
func closedServer(t *testing.T, titleByRepo map[string]string) (string, *http.Cookie, *settingspkg.Store) {
	t.Helper()

	now := time.Now().UTC()
	var l dashboard.ClosedIssues
	number := 0
	for repo, title := range titleByRepo {
		number++
		l.Record(dashboard.ClosedIssue{
			Forge: dashboard.ForgeGitHub, Repo: repo, Number: number, Title: title,
			CreatedAt: now.Add(-3 * time.Hour), ClosedAt: now.Add(-time.Hour), CloseReason: dashboard.CloseCompleted,
		})
	}
	srvURL, cookie := closedIssuesServer(t, &l)
	stored, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)

	return srvURL, cookie, stored.(*settingspkg.Store)
}

func closedRepos(t *testing.T, srvURL string, cookie *http.Cookie) []string {
	t.Helper()

	_, got := record(t, http.MethodGet, srvURL+"/api/v1/issues/closed", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	var reply struct {
		Items []dashboard.ClosedIssue `json:"items"`
	}
	require.NoError(t, json.Unmarshal(got.body, &reply))
	repos := []string{}
	for _, it := range reply.Items {
		repos = append(repos, it.Repo)
	}

	return repos
}

func TestClosedIssues_LeavesOutReposIgnoredForIssues(t *testing.T) {
	t.Parallel()

	srvURL, cookie, store := closedServer(t, map[string]string{"o/kept": "a", "o/issues": "b", "o/both": "c", "o/prs": "d"})
	require.NoError(t, store.IgnoreRepo(t.Context(), "github", "o/issues", false, true))
	require.NoError(t, store.IgnoreRepo(t.Context(), "github", "o/both", true, true))
	require.NoError(t, store.IgnoreRepo(t.Context(), "github", "o/prs", true, false))

	assert.ElementsMatch(t, []string{"o/kept", "o/prs"}, closedRepos(t, srvURL, cookie))
}

func TestClosedIssues_CountsAgainOnceARepoIsNoLongerIgnored(t *testing.T) {
	t.Parallel()

	srvURL, cookie, store := closedServer(t, map[string]string{"o/r": "a"})
	require.NoError(t, store.IgnoreRepo(t.Context(), "github", "o/r", false, true))
	require.Empty(t, closedRepos(t, srvURL, cookie))

	require.NoError(t, store.UnignoreRepo(t.Context(), "github", "o/r"))

	assert.Equal(t, []string{"o/r"}, closedRepos(t, srvURL, cookie))
}

func TestClosedIssues_LeavesOutTitlesTheSettingsHide(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := closedServer(t, map[string]string{"o/kept": "A real bug", "o/pattern": "Weekly report 3", "o/renovate": "Dependency Dashboard"})
	status, _ := putSettings(t, srvURL, `{"forgejoUrl":"https://git.example","ignoredTitles":["^weekly report"],"hideDependencyDashboard":true}`, cookie)
	require.Equal(t, http.StatusOK, status)

	assert.Equal(t, []string{"o/kept"}, closedRepos(t, srvURL, cookie))
}
