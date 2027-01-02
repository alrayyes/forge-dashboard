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

func historyRunJSON(id int, event string) map[string]any {
	at := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC).Add(time.Duration(id) * time.Hour).Format(time.RFC3339)

	return map[string]any{
		"id": id, "event": event, "status": "completed", "conclusion": "success", "head_sha": "abc", "head_branch": "topic",
		"html_url": "https://github.com/alrayyes/a/actions/runs/1", "created_at": at, "run_started_at": at, "updated_at": at,
		"actor": map[string]any{"login": "demo-a"}, "triggering_actor": map[string]any{"login": "demo-b"},
	}
}

// runHistoryServer answers each event's filtered read with its own runs.
func runHistoryServer(t *testing.T, byEvent map[string][]map[string]any) (*github.Client, *[]string) {
	t.Helper()

	asked := &[]string{}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /repos/alrayyes/a/actions/workflows/nightly.yml/runs", func(w http.ResponseWriter, r *http.Request) {
		*asked = append(*asked, r.URL.Query().Encode())
		runs := byEvent[r.URL.Query().Get("event")]
		writeJSON(t, w, map[string]any{"total_count": len(runs), "workflow_runs": runs})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", srv.URL), asked
}

func TestWorkflowRunHistory(t *testing.T) {
	t.Parallel()

	client, asked := runHistoryServer(t, map[string][]map[string]any{
		"schedule":          {historyRunJSON(5, "schedule"), historyRunJSON(2, "schedule")},
		"workflow_dispatch": {historyRunJSON(3, "workflow_dispatch")},
	})

	got, err := client.WorkflowRunHistory(t.Context(), "alrayyes", "a", "nightly.yml")

	require.NoError(t, err)
	assert.Equal(t, []string{"event=schedule&per_page=30", "event=workflow_dispatch&per_page=30"}, *asked, "one read for each event, on every branch")
	assert.Equal(t, "https://github.com/alrayyes/a/actions/workflows/nightly.yml", got.URL)
	assert.False(t, got.OlderRunsUnread)
	require.Len(t, got.Runs, 3)
	assert.Equal(t, []int64{5, 3, 2}, []int64{got.Runs[0].ID, got.Runs[1].ID, got.Runs[2].ID})
	assert.Equal(t, dashboard.TriggerSchedule, got.Runs[0].Trigger)
	assert.Empty(t, got.Runs[0].Actor, "a schedule's run names nobody")
	assert.Empty(t, got.Runs[0].Branch)
	assert.Equal(t, dashboard.TriggerHand, got.Runs[1].Trigger)
	assert.Equal(t, "demo-a", got.Runs[1].Actor, "who started it, not who reran it")
	assert.Equal(t, "topic", got.Runs[1].Branch)
}

func TestWorkflowRunHistoryKeepsTheNewestThirty(t *testing.T) {
	t.Parallel()

	byEvent := map[string][]map[string]any{}
	for id := 60; id > 30; id-- {
		byEvent["schedule"] = append(byEvent["schedule"], historyRunJSON(id, "schedule"))
	}
	byEvent["workflow_dispatch"] = []map[string]any{historyRunJSON(61, "workflow_dispatch"), historyRunJSON(1, "workflow_dispatch")}
	client, _ := runHistoryServer(t, byEvent)

	got, err := client.WorkflowRunHistory(t.Context(), "alrayyes", "a", "nightly.yml")

	require.NoError(t, err)
	require.Len(t, got.Runs, 30)
	assert.Equal(t, int64(61), got.Runs[0].ID)
	assert.Equal(t, int64(32), got.Runs[29].ID)
}

func TestWorkflowRunHistoryOfNoRuns(t *testing.T) {
	t.Parallel()

	client, _ := runHistoryServer(t, nil)

	got, err := client.WorkflowRunHistory(t.Context(), "alrayyes", "a", "nightly.yml")

	require.NoError(t, err)
	assert.Empty(t, got.Runs)
	assert.NotNil(t, got.Runs)
}
