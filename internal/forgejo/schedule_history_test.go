package forgejo_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func historyIDs(runs []dashboard.HistoryRun) []int64 {
	ids := make([]int64, 0, len(runs))
	for _, r := range runs {
		ids = append(ids, r.ID)
	}

	return ids
}

func TestWorkflowRunHistory(t *testing.T) {
	t.Parallel()

	hand := branchHandRunJSON(8, "topic")
	hand["trigger_user"] = map[string]any{"login": "demo-a"}
	scheduled := scheduleRunJSON(7, "schedule", "failure")
	scheduled["trigger_user"] = map[string]any{"login": "demo-b"}
	other := scheduleRunJSON(6, "schedule", "success")
	other["workflow_id"] = "ci.yml"
	client, url := scheduleServer(t, 5, []map[string]any{scheduleRunJSON(9, "push", "success"), hand}, []map[string]any{scheduled, other, scheduleRunJSON(5, "schedule", "success")})

	got, err := client.WorkflowRunHistory(t.Context(), "alrayyes", "a", "nightly.yml")

	require.NoError(t, err)
	assert.Equal(t, url+"/alrayyes/a/actions?workflow=nightly.yml", got.URL)
	assert.False(t, got.OlderRunsUnread)
	require.Equal(t, []int64{8, 7, 5}, historyIDs(got.Runs))
	assert.Equal(t, dashboard.TriggerHand, got.Runs[0].Trigger)
	assert.Equal(t, "demo-a", got.Runs[0].Actor)
	assert.Equal(t, "topic", got.Runs[0].Branch)
	assert.Equal(t, dashboard.TriggerSchedule, got.Runs[1].Trigger)
	assert.Equal(t, dashboard.ScheduleRunFailure, got.Runs[1].Status)
	assert.Empty(t, got.Runs[1].Actor, "a schedule's run names nobody")
	assert.Empty(t, got.Runs[1].Branch)
	assert.Equal(t, time.Date(2026, 12, 1, 2, 59, 0, 0, time.UTC), got.Runs[1].CreatedAt)
}

func TestWorkflowRunHistoryStopsAtThirty(t *testing.T) {
	t.Parallel()

	page := make([]map[string]any, 0, 50)
	for id := 100; id > 50; id-- {
		page = append(page, scheduleRunJSON(id, "schedule", "success"))
	}
	// Only one page is served, so reading a second would end the search unread.
	client, _ := scheduleServer(t, 500, page)

	got, err := client.WorkflowRunHistory(t.Context(), "alrayyes", "a", "nightly.yml")

	require.NoError(t, err)
	assert.Len(t, got.Runs, 30)
	assert.Equal(t, int64(100), got.Runs[0].ID)
	assert.False(t, got.OlderRunsUnread)
}

func TestWorkflowRunHistorySaysWhenOlderRunsAreUnread(t *testing.T) {
	t.Parallel()

	pushes := []map[string]any{scheduleRunJSON(9, "push", "success")}
	client, _ := scheduleServer(t, 500, pushes, pushes, pushes, []map[string]any{scheduleRunJSON(1, "schedule", "success")})

	got, err := client.WorkflowRunHistory(t.Context(), "alrayyes", "a", "nightly.yml")

	require.NoError(t, err)
	assert.Empty(t, got.Runs)
	assert.NotNil(t, got.Runs)
	assert.True(t, got.OlderRunsUnread)
}

// A run that starts between two page reads pushes another onto the next page.
func TestWorkflowRunHistoryListsARunOnce(t *testing.T) {
	t.Parallel()

	client, _ := scheduleServer(t, 4,
		[]map[string]any{scheduleRunJSON(9, "schedule", "success"), scheduleRunJSON(8, "schedule", "success")},
		[]map[string]any{scheduleRunJSON(8, "schedule", "success"), scheduleRunJSON(7, "schedule", "success")})

	got, err := client.WorkflowRunHistory(t.Context(), "alrayyes", "a", "nightly.yml")

	require.NoError(t, err)
	assert.Equal(t, []int64{9, 8, 7}, historyIDs(got.Runs))
}
