package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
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

// issuesStatusServer serves one public repo whose issue list answers with
// status, carrying rate-limit headers when rateLimited.
func issuesStatusServer(t *testing.T, status int, rateLimited bool) *httptest.Server {
	t.Helper()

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
	mux.HandleFunc("/repos/alrayyes/a/pulls", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
		if rateLimited {
			w.Header().Set("X-RateLimit-Limit", "60")
			w.Header().Set("X-RateLimit-Remaining", "0")
			w.Header().Set("X-RateLimit-Reset", "4102444800")
		}
		w.WriteHeader(status)
		writeJSON(t, w, map[string]string{"message": "nope"})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

// The request log feeds the API stats, so a 410 from a repo with issues off must
// read as the success it is, while real failures stay errors and still flag the repo.
func TestFetch_NoToken_RecordsTheIssueReadByItsOutcome(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		status      int
		rateLimited bool
		success     bool
		failed      bool
	}{
		"issues disabled":    {status: http.StatusGone, success: true},
		"server error":       {status: http.StatusInternalServerError, failed: true},
		"rate limit headers": {status: http.StatusForbidden, rateLimited: true, failed: true},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srv := issuesStatusServer(t, tc.status, tc.rateLimited)
			rec := &fakeRecorder{}
			result := github.NewClient("", "alrayyes", srv.URL, rec).Fetch(t.Context())

			var got []requestlog.Entry
			for _, e := range rec.all() {
				if e.Endpoint == "/repos/alrayyes/a/issues" {
					got = append(got, e)
				}
			}
			require.Len(t, got, 1)
			assert.Equal(t, tc.success, got[0].Outcome == requestlog.OutcomeSuccess)
			assert.Equal(t, tc.failed, len(result.FailedRepos) == 1)
		})
	}
}
