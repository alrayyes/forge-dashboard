package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// countsOf is the stars and forks of the row named fullName.
func countsOf(t *testing.T, repos []dashboard.Repo, fullName string) [2]int {
	t.Helper()

	for _, r := range repos {
		if r.FullName == fullName {
			return [2]int{r.Stars, r.Forks}
		}
	}
	require.FailNow(t, "repo row not found", fullName)

	return [2]int{}
}

func TestFetch_TokenPath_CarriesTheStarAndForkCounts(t *testing.T) {
	t.Parallel()

	result, _ := fetchTokenRepos(t, tokenRepoNode(map[string]any{"stargazerCount": 1200, "forkCount": 86}))

	assert.Equal(t, [2]int{1200, 86}, countsOf(t, result.Repos, "alrayyes/a"))
}

func TestFetch_TokenPath_AsksForTheStarAndForkCounts(t *testing.T) {
	t.Parallel()

	_, query := fetchTokenRepos(t, tokenRepoNode(nil))

	assert.Contains(t, query, "stargazerCount forkCount")
}

func TestFetch_UsernameListing_CarriesTheStarAndForkCounts(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{
			"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"},
			"stargazers_count": 3, "forks_count": 2,
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []map[string]any{}) })
	mux.HandleFunc("/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []map[string]any{}) })
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	assert.Equal(t, [2]int{3, 2}, countsOf(t, result.Repos, "alrayyes/a"))
}

func TestFetch_Incremental_SkippedAndFetchedRepos_BothCarryCounts(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	s.stars["a"], s.stars["b"] = 3, 7
	client := s.client()
	client.Fetch(t.Context())
	s.reset()
	s.pushedAt["a"] = "2026-02-01T00:00:00Z"

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.Equal(t, []string{"alrayyes/b"}, result.Unchanged, "b is skipped and a is fetched")
	assert.Equal(t, [2]int{3, 4}, countsOf(t, result.Repos, "alrayyes/a"), "the fetched repo")
	assert.Equal(t, [2]int{7, 8}, countsOf(t, result.Repos, "alrayyes/b"), "the skipped repo")
}

func TestAppFetch_Incremental_SkippedAndFetchedRepos_BothCarryCounts(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b")
	s.stars["a"], s.stars["b"] = 3, 7
	client := s.client()
	full := client.Fetch(t.Context())
	require.Equal(t, [2]int{3, 4}, countsOf(t, full.Repos, "alrayyes/a"), "the full pass")
	s.reset()
	s.pushedAt["a"] = "2026-02-01T00:00:00Z"

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.Equal(t, []string{"alrayyes/b"}, result.Unchanged, "b is skipped and a is fetched")
	assert.Equal(t, [2]int{3, 4}, countsOf(t, result.Repos, "alrayyes/a"), "the fetched repo")
	assert.Equal(t, [2]int{7, 8}, countsOf(t, result.Repos, "alrayyes/b"), "the skipped repo")
}
