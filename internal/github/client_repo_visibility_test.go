package github_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestFetch_TokenPath_CarriesTheRepoVisibility(t *testing.T) {
	t.Parallel()

	for graphql, want := range map[string]dashboard.Visibility{
		"PUBLIC":   dashboard.VisibilityPublic,
		"PRIVATE":  dashboard.VisibilityPrivate,
		"INTERNAL": dashboard.VisibilityInternal,
	} {
		t.Run(graphql, func(t *testing.T) {
			t.Parallel()

			result, _ := fetchTokenRepos(t, tokenRepoNode(map[string]any{"visibility": graphql}))

			require.Len(t, result.Repos, 1)
			assert.Equal(t, want, result.Repos[0].Visibility)
		})
	}
}

func TestFetch_TokenPath_AsksForTheVisibilityOfEachRepo(t *testing.T) {
	t.Parallel()

	_, query := fetchTokenRepos(t, tokenRepoNode(nil))

	assert.Contains(t, query, "visibility")
}

func TestFetch_TokenPath_UnknownVisibility_IsLeftUnset(t *testing.T) {
	t.Parallel()

	result, _ := fetchTokenRepos(t, tokenRepoNode(map[string]any{"visibility": "SOMETHING_NEW"}))

	require.Len(t, result.Repos, 1)
	assert.Empty(t, result.Repos[0].Visibility)
}

func TestFetch_UsernameListing_CarriesTheRepoVisibility(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"}, "visibility": "public", "private": false},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []map[string]any{}) })
	mux.HandleFunc("/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []map[string]any{}) })
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	require.Len(t, result.Repos, 1)
	assert.Equal(t, dashboard.VisibilityPublic, result.Repos[0].Visibility)
}

func TestAppClient_Fetch_CarriesTheVisibilityOfTheInstallationListing(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc(fmt.Sprintf("/app/installations/%d/access_tokens", testInstallationID), func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"token": "installation-token-value", "expires_at": time.Now().Add(time.Hour).UTC().Format(time.RFC3339)})
	})
	mux.HandleFunc("/installation/repositories", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"total_count": 2,
			"repositories": []map[string]any{
				{"name": "a", "full_name": "alrayyes/a", "html_url": "https://github.com/alrayyes/a", "owner": map[string]any{"login": "alrayyes"}, "visibility": "private", "private": true},
				{"name": "b", "full_name": "alrayyes/b", "html_url": "https://github.com/alrayyes/b", "owner": map[string]any{"login": "alrayyes"}, "visibility": "internal", "private": true},
			},
		})
	})
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		node := func() map[string]any {
			return map[string]any{
				"pullRequests": map[string]any{"nodes": []map[string]any{}},
				"issuesTotal":  map[string]any{"totalCount": 0},
				"issues":       map[string]any{"nodes": []map[string]any{}},
			}
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{
			"rateLimit": map[string]any{"limit": 5000, "cost": 1, "remaining": 4999, "resetAt": "2026-09-14T16:00:00Z"},
			"r0":        node(),
			"r1":        node(),
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	client, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, srv.URL)
	require.NoError(t, err)

	result := client.Fetch(t.Context())

	require.Len(t, result.Repos, 2)
	assert.Equal(t, dashboard.VisibilityPrivate, result.Repos[0].Visibility)
	assert.Equal(t, dashboard.VisibilityInternal, result.Repos[1].Visibility)
}

func TestFetch_Incremental_SkippedAndFetchedRepos_BothCarryVisibility(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	s.visibility["a"], s.visibility["b"] = "PRIVATE", "INTERNAL"
	client := s.client()
	client.Fetch(t.Context()) // a full pass records what each repo looked like
	s.reset()
	s.pushedAt["a"] = "2026-02-01T00:00:00Z"

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.Equal(t, []string{"alrayyes/b"}, result.Unchanged, "b is skipped and a is fetched")
	assert.Equal(t, dashboard.VisibilityPrivate, visibilityOf(t, result.Repos, "alrayyes/a"), "the fetched repo")
	assert.Equal(t, dashboard.VisibilityInternal, visibilityOf(t, result.Repos, "alrayyes/b"), "the skipped repo")
}

func TestFetch_Incremental_NothingChanged_SkippedReposKeepTheirVisibility(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	s.visibility["a"], s.visibility["b"] = "PUBLIC", "PRIVATE"
	client := s.client()
	client.Fetch(t.Context())
	s.reset()

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.ElementsMatch(t, []string{"alrayyes/a", "alrayyes/b"}, result.Unchanged)
	assert.Equal(t, dashboard.VisibilityPublic, visibilityOf(t, result.Repos, "alrayyes/a"))
	assert.Equal(t, dashboard.VisibilityPrivate, visibilityOf(t, result.Repos, "alrayyes/b"))
}

func visibilityOf(t *testing.T, repos []dashboard.Repo, fullName string) dashboard.Visibility {
	t.Helper()

	for _, r := range repos {
		if r.FullName == fullName {
			return r.Visibility
		}
	}
	require.FailNow(t, "repo row not found", fullName)

	return ""
}

func TestFetch_UsernameListing_WithoutVisibility_LeavesItUnset(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"}},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []map[string]any{}) })
	mux.HandleFunc("/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []map[string]any{}) })
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	require.Len(t, result.Repos, 1)
	assert.Empty(t, result.Repos[0].Visibility)
}

func TestAppFetch_Incremental_SkippedAndFetchedRepos_BothCarryVisibility(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b")
	s.visibility["a"], s.visibility["b"] = "private", "internal"
	client := s.client()
	full := client.Fetch(t.Context())
	require.Equal(t, dashboard.VisibilityPrivate, visibilityOf(t, full.Repos, "alrayyes/a"), "the full pass")
	s.reset()
	s.pushedAt["a"] = "2026-02-01T00:00:00Z"

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.Equal(t, []string{"alrayyes/b"}, result.Unchanged, "b is skipped and a is fetched")
	assert.Equal(t, dashboard.VisibilityPrivate, visibilityOf(t, result.Repos, "alrayyes/a"), "the fetched repo")
	assert.Equal(t, dashboard.VisibilityInternal, visibilityOf(t, result.Repos, "alrayyes/b"), "the skipped repo")
}
