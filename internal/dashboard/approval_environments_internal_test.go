package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func environmentsRow() MainBranch {
	attempt := func(runID int64) *DeploymentAttempt {
		return &DeploymentAttempt{State: AttemptApproval, CanApprove: true, RunID: runID, Environments: []string{"staging"}}
	}

	return MainBranch{Forge: ForgeGitHub, FullName: "o/r", Environments: &Environments{Items: []Environment{
		{Name: "staging", Attempt: attempt(9)}, {Name: "other", Attempt: attempt(8)},
	}}}
}

func assertOnlyRunNineApproved(t *testing.T, row MainBranch) {
	t.Helper()
	require.NotNil(t, row.Environments)
	items := row.Environments.Items
	assert.False(t, items[0].Attempt.CanApprove)
	assert.Equal(t, AttemptWaiting, items[0].Attempt.State)
	assert.Empty(t, items[0].Attempt.Environments)
	assert.True(t, items[1].Attempt.CanApprove, "another run still waits")
}

func TestApply_AnApproval_ClearsTheEnvironmentsItsRunWaitedOn(t *testing.T) {
	t.Parallel()
	start := newBoard()
	start.snap.MainBranches = []MainBranch{environmentsRow()}
	before := start.snap.MainBranches[0]

	approved, _ := apply(start, runApproved{forge: ForgeGitHub, repo: "o/r", runID: 9, seq: 5}, time.Now())
	older, _ := apply(approved, branchRead{forge: ForgeGitHub, seq: 5, fullName: "o/r", branch: environmentsRow()}, time.Now())

	assertOnlyRunNineApproved(t, approved.snap.MainBranches[0])
	assertOnlyRunNineApproved(t, older.snap.MainBranches[0])
	assert.True(t, before.Environments.Items[0].Attempt.CanApprove, "an older snapshot is never edited")
}
