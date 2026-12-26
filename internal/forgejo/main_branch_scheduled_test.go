package forgejo_test

import (
	"context"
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
// so the newest finished one of each workflow is recorded from it, with no
// request of its own.
func TestReadMainBranch_RecordsTheNewestFinishedScheduledRunOfEachWorkflow(t *testing.T) {
	t.Parallel()

	pushed := actionRun(9, "main", "cafef00d", "success", started, stopped)
	srv := &mainBranchServer{commit: goodCommit(), runs: []map[string]any{
		pushed,
		scheduled(8, "nightly.yml", "running"),
		scheduled(7, "nightly.yml", "failure"),
		scheduled(6, "weekly.yml", "cancelled"),
		scheduled(5, "weekly.yml", "success"),
		scheduled(4, "nightly.yml", "success"),
	}}
	client := srv.start(t)
	var got scheduledRecorder
	client.SetScheduledRunRecorder(&got)

	row, err := client.ReadMainBranch(t.Context(), repoA)
	require.NoError(t, err)

	assert.Equal(t, dashboard.MainBranchPassed, row.Status)
	require.Len(t, got, 2)
	assert.Equal(t, "nightly.yml", got[0].Workflow)
	assert.Equal(t, int64(7), got[0].RunID)
	assert.True(t, got[0].Failed)
	assert.Equal(t, "alrayyes/a", got[0].Repo)
	assert.Equal(t, dashboard.ForgeForgejo, got[0].Forge)
	assert.Equal(t, "https://forge.example/alrayyes/a/actions/runs/7", got[0].URL)
	assert.False(t, got[0].FinishedAt.IsZero())
	assert.Equal(t, "weekly.yml", got[1].Workflow)
	assert.Equal(t, int64(5), got[1].RunID)
	assert.False(t, got[1].Failed)
}
