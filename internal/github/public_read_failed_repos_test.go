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

// publicReadServer serves one public repo whose pull request and issue lists
// answer with the given statuses; 200 is an empty list.
func publicReadServer(t *testing.T, pullsStatus, issuesStatus int) *httptest.Server {
	t.Helper()

	list := func(status int) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) {
			if status != http.StatusOK {
				http.Error(w, "boom", status)

				return
			}
			writeJSON(t, w, []map[string]any{})
		}
	}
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
	mux.HandleFunc("/repos/alrayyes/a/pulls", list(pullsStatus))
	mux.HandleFunc("/repos/alrayyes/a/issues", list(issuesStatus))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func TestFetch_NoToken_NamesARepoWhosePullRequestListFailed(t *testing.T) {
	t.Parallel()

	srv := publicReadServer(t, http.StatusInternalServerError, http.StatusOK)
	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, []dashboard.FailedRepo{{FullName: "alrayyes/a", PullRequests: true}}, result.FailedRepos)
}

func TestFetch_NoToken_NamesARepoWhoseIssueListFailed(t *testing.T) {
	t.Parallel()

	srv := publicReadServer(t, http.StatusOK, http.StatusInternalServerError)
	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, []dashboard.FailedRepo{{FullName: "alrayyes/a", Issues: true}}, result.FailedRepos)
}

func TestFetch_NoToken_NamesNoRepoWhenBothListsAnswer(t *testing.T) {
	t.Parallel()

	srv := publicReadServer(t, http.StatusOK, http.StatusOK)
	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Empty(t, result.FailedRepos)
}

// GitHub answers 410 for the issues of a repo that has them switched off. That
// is an empty list, not a failure to keep stale rows for on every refresh.
func TestFetch_NoToken_ARepoWithIssuesDisabledIsNotAFailure(t *testing.T) {
	t.Parallel()

	srv := publicReadServer(t, http.StatusOK, http.StatusGone)
	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Empty(t, result.FailedRepos)
	assert.Empty(t, result.Issues)
}

func TestFetch_NoToken_NamesARepoWhosePullRequestListGoneAndIssuesDisabled(t *testing.T) {
	t.Parallel()

	srv := publicReadServer(t, http.StatusInternalServerError, http.StatusGone)
	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	assert.Equal(t, []dashboard.FailedRepo{{FullName: "alrayyes/a", PullRequests: true}}, result.FailedRepos)
}
