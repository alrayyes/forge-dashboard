package forgejo_test

import (
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.ScheduleLister = (*forgejo.Client)(nil)

// scheduleServer plays a repository with one scheduled workflow. pages are the
// run list's pages and total what the list says it holds.
func scheduleServer(t *testing.T, total int, pages ...[]map[string]any) (*forgejo.Client, string) {
	t.Helper()

	const contents = "/api/v1/repos/alrayyes/a/contents/"
	files := map[string]string{
		"nightly.yml": "name: Nightly\non:\n  schedule:\n    - cron: '0 3 * * *'\n",
		"ci.yml":      "on: push\n",
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+contents+".forgejo/workflows", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"type": "file", "name": "ci.yml", "sha": "c1"}, {"type": "file", "name": "nightly.yml", "sha": "n1"}})
	})
	mux.HandleFunc("GET "+contents+".forgejo/workflows/{file}", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(t, w, map[string]any{"type": "file", "encoding": "base64", "content": base64.StdEncoding.EncodeToString([]byte(files[r.PathValue("file")]))})
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "nightly.yml", r.URL.Query().Get("workflow_id"))
		page, err := strconv.Atoi(r.URL.Query().Get("page"))
		assert.NoError(t, err)
		runs := []map[string]any{}
		if page >= 1 && page <= len(pages) {
			runs = pages[page-1]
		}
		writeJSON(t, w, map[string]any{"workflow_runs": runs, "total_count": total})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token"), srv.URL
}

func scheduleRunJSON(id int, trigger, status string) map[string]any {
	return map[string]any{
		"id": id, "workflow_id": "nightly.yml", "trigger_event": trigger, "event": "push", "status": status, "prettyref": "main",
		"commit_sha": "ABC", "html_url": "https://forge.example/run", "created": "2026-12-01T02:59:00Z", "started": "2026-12-01T03:00:00Z", "stopped": "2026-12-01T03:05:00Z",
	}
}

func TestListWorkflowSchedules(t *testing.T) {
	t.Parallel()

	client, url := scheduleServer(t, 0)

	got, err := client.ListWorkflowSchedules(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.True(t, client.ReadsSchedules())
	assert.Equal(t, []dashboard.WorkflowSchedule{{
		File: "nightly.yml", Name: "Nightly", URL: url + "/alrayyes/a/actions?workflow=nightly.yml",
		Schedules: []dashboard.CronLine{{Cron: "0 3 * * *"}}, State: dashboard.WorkflowStateUnknown,
	}}, got)
}

func TestListWorkflowSchedulesWithoutAWorkflowDirectory(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(srv.Close)

	got, err := forgejo.NewClient(srv.URL, "test-token").ListWorkflowSchedules(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Empty(t, got)
}

func TestLastScheduledRun(t *testing.T) {
	t.Parallel()

	started := time.Date(2026, 12, 1, 3, 0, 0, 0, time.UTC)
	for name, tt := range map[string]struct {
		status   string
		want     dashboard.ScheduleRunStatus
		finished time.Time
	}{
		"passed":    {"success", dashboard.ScheduleRunSuccess, started.Add(5 * time.Minute)},
		"failed":    {"failure", dashboard.ScheduleRunFailure, started.Add(5 * time.Minute)},
		"cancelled": {"cancelled", dashboard.ScheduleRunCancelled, started.Add(5 * time.Minute)},
		"skipped":   {"skipped", dashboard.ScheduleRunSkipped, started.Add(5 * time.Minute)},
		"running":   {"running", dashboard.ScheduleRunRunning, time.Time{}},
		"waiting":   {"waiting", dashboard.ScheduleRunQueued, time.Time{}},
		"held":      {"blocked", dashboard.ScheduleRunQueued, time.Time{}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			// A run by hand since is not a scheduled one.
			client, _ := scheduleServer(t, 2, []map[string]any{scheduleRunJSON(9, "workflow_dispatch", "success"), scheduleRunJSON(8, "schedule", tt.status)})

			got, err := client.LastScheduledRun(t.Context(), "alrayyes", "a", "nightly.yml")

			require.NoError(t, err)
			assert.Equal(t, &dashboard.ScheduleRun{ID: 8, Status: tt.want, URL: "https://forge.example/run", Commit: "abc", CreatedAt: started.Add(-time.Minute), StartedAt: started, FinishedAt: tt.finished}, got)
		})
	}
}

func TestLastScheduledRunThatAwaitsApproval(t *testing.T) {
	t.Parallel()

	run := scheduleRunJSON(8, "schedule", "blocked")
	run["need_approval"] = true
	client, _ := scheduleServer(t, 1, []map[string]any{run})

	got, err := client.LastScheduledRun(t.Context(), "alrayyes", "a", "nightly.yml")

	require.NoError(t, err)
	assert.Equal(t, dashboard.ScheduleRunAwaitingApproval, got.Status)
}

func TestLastScheduledRunThatNeverWas(t *testing.T) {
	t.Parallel()

	client, _ := scheduleServer(t, 1, []map[string]any{scheduleRunJSON(9, "workflow_dispatch", "success")})

	got, err := client.LastScheduledRun(t.Context(), "alrayyes", "a", "nightly.yml")

	require.NoError(t, err)
	assert.Nil(t, got)
}

func TestLastScheduledRunFurtherDownTheList(t *testing.T) {
	t.Parallel()

	client, _ := scheduleServer(t, 2, []map[string]any{scheduleRunJSON(9, "push", "success")}, []map[string]any{scheduleRunJSON(8, "schedule", "success")})

	got, err := client.LastScheduledRun(t.Context(), "alrayyes", "a", "nightly.yml")

	require.NoError(t, err)
	assert.Equal(t, int64(8), got.ID)
}

func TestLastScheduledRunOutOfReachIsNotNever(t *testing.T) {
	t.Parallel()

	other := []map[string]any{scheduleRunJSON(9, "push", "success")}
	client, _ := scheduleServer(t, 500, other, other, other, other)

	got, err := client.LastScheduledRun(t.Context(), "alrayyes", "a", "nightly.yml")

	require.ErrorIs(t, err, dashboard.ErrScheduledRunOutOfReach)
	assert.Nil(t, got)
}
