package github_test

import (
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.ScheduleLister = (*github.Client)(nil)

func scheduleServer(t *testing.T, runs ...map[string]any) *github.Client {
	t.Helper()

	const contents = "/repos/alrayyes/a/contents/.github/workflows"
	files := map[string]string{
		"nightly.yml": "name: Nightly\non:\n  schedule:\n    - cron: '0 3 * * *'\n",
		"old.yml":     "on:\n  schedule:\n    - cron: '0 4 * * *'\n",
		"ci.yml":      "on: push\n",
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+contents, func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{
			{"type": "file", "name": "ci.yml", "sha": "c1"},
			{"type": "file", "name": "nightly.yml", "sha": "n1"},
			{"type": "file", "name": "old.yml", "sha": "o1"},
		})
	})
	mux.HandleFunc("GET "+contents+"/{file}", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(t, w, map[string]any{"type": "file", "encoding": "base64", "content": base64.StdEncoding.EncodeToString([]byte(files[r.PathValue("file")]))})
	})
	mux.HandleFunc("GET /repos/alrayyes/a/actions/workflows", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 2, "workflows": []map[string]any{
			{"id": 1, "path": ".github/workflows/nightly.yml", "state": "disabled_inactivity"},
			{"id": 2, "path": ".github/workflows/old.yml", "state": "deleted"},
		}})
	})
	mux.HandleFunc("GET /repos/alrayyes/a/actions/workflows/nightly.yml/runs", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "schedule", r.URL.Query().Get("event"))
		assert.Equal(t, "1", r.URL.Query().Get("per_page"))
		writeJSON(t, w, map[string]any{"total_count": len(runs), "workflow_runs": runs})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", srv.URL)
}

func TestListWorkflowSchedules(t *testing.T) {
	t.Parallel()

	client := scheduleServer(t)

	got, err := client.ListWorkflowSchedules(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.True(t, client.ReadsSchedules())
	// The one GitHub calls deleted is gone.
	assert.Equal(t, []dashboard.WorkflowSchedule{{
		File: "nightly.yml", Name: "Nightly", URL: "https://github.com/alrayyes/a/actions/workflows/nightly.yml",
		Schedules: []dashboard.CronLine{{Cron: "0 3 * * *"}}, State: dashboard.WorkflowDisabledInactivity,
	}}, got)
}

func TestListWorkflowSchedulesWithoutAWorkflowDirectory(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(srv.Close)

	got, err := github.NewClient("test-token", srv.URL).ListWorkflowSchedules(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Empty(t, got)
}

func TestLastScheduledRun(t *testing.T) {
	t.Parallel()

	started := time.Date(2026, 12, 1, 3, 0, 0, 0, time.UTC)
	for name, tt := range map[string]struct {
		status, conclusion string
		want               dashboard.ScheduleRunStatus
		finished           time.Time
	}{
		"passed":     {"completed", "success", dashboard.ScheduleRunSuccess, started.Add(5 * time.Minute)},
		"failed":     {"completed", "failure", dashboard.ScheduleRunFailure, started.Add(5 * time.Minute)},
		"timed out":  {"completed", "timed_out", dashboard.ScheduleRunFailure, started.Add(5 * time.Minute)},
		"cancelled":  {"completed", "cancelled", dashboard.ScheduleRunCancelled, started.Add(5 * time.Minute)},
		"skipped":    {"completed", "skipped", dashboard.ScheduleRunSkipped, started.Add(5 * time.Minute)},
		"neutral":    {"completed", "neutral", dashboard.ScheduleRunOther, started.Add(5 * time.Minute)},
		"running":    {"in_progress", "", dashboard.ScheduleRunRunning, time.Time{}},
		"queued":     {"queued", "", dashboard.ScheduleRunQueued, time.Time{}},
		"held":       {"waiting", "", dashboard.ScheduleRunAwaitingApproval, time.Time{}},
		"unapproved": {"completed", "action_required", dashboard.ScheduleRunAwaitingApproval, started.Add(5 * time.Minute)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			client := scheduleServer(t, map[string]any{
				"id": 7, "status": tt.status, "conclusion": tt.conclusion, "head_sha": "abc", "html_url": "https://github.com/alrayyes/a/actions/runs/7",
				"created_at": "2026-12-01T02:59:00Z", "run_started_at": "2026-12-01T03:00:00Z", "updated_at": "2026-12-01T03:05:00Z",
			})

			got, err := client.LastScheduledRun(t.Context(), "alrayyes", "a", "nightly.yml")

			require.NoError(t, err)
			assert.Equal(t, &dashboard.ScheduleRun{ID: 7, Status: tt.want, URL: "https://github.com/alrayyes/a/actions/runs/7", Commit: "abc", CreatedAt: started.Add(-time.Minute), StartedAt: started, FinishedAt: tt.finished}, got)
		})
	}
}

func TestLastScheduledRunThatNeverWas(t *testing.T) {
	t.Parallel()

	got, err := scheduleServer(t).LastScheduledRun(t.Context(), "alrayyes", "a", "nightly.yml")

	require.NoError(t, err)
	assert.Nil(t, got)
}

func TestLastScheduledRunThatCannotBeReadIsAnError(t *testing.T) {
	t.Parallel()

	got, err := scheduleServer(t).LastScheduledRun(t.Context(), "alrayyes", "a", "gone.yml")

	require.Error(t, err)
	assert.Nil(t, got)
}
