package github_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.RunChecksReader = (*github.Client)(nil)

func TestRunChecks_ListsEveryJobWithTheFailedOnesDetail(t *testing.T) {
	t.Parallel()

	job := func(id int, name, status, conclusion string) map[string]any {
		return map[string]any{
			"id": id, "run_id": 41, "name": name, "status": status, "conclusion": conclusion,
			"run_attempt": 2, "workflow_name": "Nightly", "head_sha": "abc", "html_url": "https://x/job/" + name,
			"started_at": "2026-12-26T02:00:00Z",
			"steps": []any{
				map[string]any{"name": "Check out", "conclusion": "success"},
				map[string]any{"name": "Run the tests", "conclusion": conclusion},
			},
		}
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/demo-lab/portal/actions/runs/41/jobs", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") == "2" {
			writeJSON(t, w, map[string]any{"total_count": 4, "jobs": []any{job(4, "e2e", "in_progress", "")}})

			return
		}
		w.Header().Set("Link", "<http://"+r.Host+r.URL.Path+"?page=2>; rel=\"next\"")
		writeJSON(t, w, map[string]any{"total_count": 4, "jobs": []any{
			job(1, "lint", "completed", "success"), job(2, "test", "completed", "failure"), job(3, "deploy", "completed", "skipped"),
		}})
	})
	mux.HandleFunc("/repos/demo-lab/portal/actions/jobs/2/logs", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/blob", http.StatusFound)
	})
	mux.HandleFunc("/blob", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "boom\n")
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	got, err := github.NewClient("test-token", srv.URL).
		RunChecks(t.Context(), "demo-lab", "portal", dashboard.ScheduleRun{ID: 41}, "nightly.yml")

	require.NoError(t, err)
	require.Len(t, got, 4)
	assert.Equal(t, []dashboard.CheckState{
		dashboard.CheckSuccess, dashboard.CheckFailure, dashboard.CheckSkipped, dashboard.CheckRunning,
	}, []dashboard.CheckState{got[0].State, got[1].State, got[2].State, got[3].State})
	failed := got[1]
	assert.Equal(t, "Run the tests", failed.FailedStep)
	assert.Contains(t, failed.Excerpt, "boom")
	assert.Equal(t, "Nightly", failed.Workflow)
	assert.EqualValues(t, 41, failed.RunID)
	assert.EqualValues(t, 2, failed.JobID)
	assert.EqualValues(t, 2, failed.RunAttempt)
	assert.Equal(t, "https://x/job/test", failed.URL)
	require.NotNil(t, failed.StartedAt)
	assert.Equal(t, time.Date(2026, 12, 26, 2, 0, 0, 0, time.UTC), failed.StartedAt.UTC())
	assert.Empty(t, got[0].FailedStep)
	assert.Empty(t, got[0].Excerpt)
}

func TestRunChecks_AGoneRunIsANotFoundClientError(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(srv.Close)

	_, err := github.NewClient("test-token", srv.URL).
		RunChecks(t.Context(), "demo-lab", "portal", dashboard.ScheduleRun{ID: 41}, "nightly.yml")

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
}
