package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.FailedRunJobsReader = (*github.Client)(nil)

func TestFailedRunJobs_ReadsEveryPageAndKeepsTheFailedOnes(t *testing.T) {
	t.Parallel()

	job := func(id int, name, conclusion string) map[string]any {
		return map[string]any{
			"id": id, "name": name, "status": "completed", "conclusion": conclusion,
			"run_attempt": 2, "completed_at": "2026-12-26T02:00:00Z",
		}
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/demo-lab/portal/actions/runs/41/jobs", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") == "2" {
			writeJSON(t, w, map[string]any{"total_count": 4, "jobs": []any{job(4, "e2e", "timed_out")}})

			return
		}
		w.Header().Set("Link", "<http://"+r.Host+r.URL.Path+"?page=2>; rel=\"next\"")
		writeJSON(t, w, map[string]any{"total_count": 4, "jobs": []any{
			job(1, "lint", "success"), job(2, "test", "failure"), job(3, "deploy", "skipped"),
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	got, err := github.NewClient("test-token", srv.URL).FailedRunJobs(t.Context(), "demo-lab", "portal", 41)

	require.NoError(t, err)
	done := time.Date(2026, 12, 26, 2, 0, 0, 0, time.UTC)
	assert.Equal(t, []dashboard.FailedJob{
		{JobID: 2, Name: "test", CompletedAt: &done, Attempt: 2},
		{JobID: 4, Name: "e2e", CompletedAt: &done, Attempt: 2},
	}, got)
}

func TestFailedRunJobs_AGoneRunIsANotFoundClientError(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(srv.Close)

	_, err := github.NewClient("test-token", srv.URL).FailedRunJobs(t.Context(), "demo-lab", "portal", 41)

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
}
