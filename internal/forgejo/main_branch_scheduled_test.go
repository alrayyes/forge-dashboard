package forgejo_test

import (
	"context"
	"slices"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type scheduledRecorder []dashboard.ScheduledRun

func (r *scheduledRecorder) RecordScheduledRun(_ context.Context, run dashboard.ScheduledRun) error {
	*r = append(*r, run)

	return nil
}

// scheduled is a run a schedule started, on a commit a later push replaced.
func scheduled(id int, workflow, status string) map[string]any {
	run := actionRun(id, "main", "0ld0ld0ld", status, started, stopped)
	run["workflow_id"] = workflow
	run["trigger_event"] = "schedule"

	return run
}

// The runs list the row is read from holds the scheduled runs of older commits,
// so each workflow's are recorded from it, with no request of its own: the
// finished ones back to the newest that passed, oldest first, so that a pass
// between two reads still ends a streak of failures.
func TestReadMainBranch_RecordsEachWorkflowsScheduledRunsSinceItLastPassed(t *testing.T) {
	t.Parallel()

	pushed := actionRun(9, "main", "cafef00d", "success", started, stopped)
	srv := &mainBranchServer{commit: goodCommit(), runs: []map[string]any{
		pushed,
		scheduled(8, "nightly.yml", "running"),
		scheduled(7, "nightly.yml", "failure"),
		scheduled(6, "weekly.yml", "cancelled"),
		scheduled(5, "weekly.yml", "success"),
		scheduled(4, "nightly.yml", "success"),
		scheduled(3, "nightly.yml", "failure"),
	}}
	client := srv.start(t)
	var got scheduledRecorder
	client.SetScheduledRunRecorder(&got)

	row, err := client.ReadMainBranch(t.Context(), repoA)
	require.NoError(t, err)

	assert.Equal(t, dashboard.MainBranchPassed, row.Status)
	require.Len(t, got, 3)
	recorded := map[string][]int64{}
	for _, r := range got {
		recorded[r.Workflow] = append(recorded[r.Workflow], r.RunID)
	}
	assert.Equal(t, map[string][]int64{"nightly.yml": {4, 7}, "weekly.yml": {5}}, recorded)
	i := slices.IndexFunc(got, func(r dashboard.ScheduledRun) bool { return r.RunID == 7 })
	assert.True(t, got[i].Failed)
	assert.Equal(t, "alrayyes/a", got[i].Repo)
	assert.Equal(t, dashboard.ForgeForgejo, got[i].Forge)
	assert.Equal(t, "https://forge.example/alrayyes/a/actions/runs/7", got[i].URL)
	assert.False(t, got[i].FinishedAt.IsZero())
}
