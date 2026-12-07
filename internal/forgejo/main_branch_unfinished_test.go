package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A failure outranks a running run in the status, so the status alone does not
// say the pipeline is over.
func TestReadMainBranch_ABranchWithAnythingLeftToRunHasNoFinishTime(t *testing.T) {
	t.Parallel()

	const (
		began = "2026-10-10T09:01:00Z"
		ended = "2026-10-10T09:02:00Z"
		never = "0001-01-01T00:00:00Z"
	)
	failed := actionRun(1, "main", "cafef00d", "failure", began, ended)
	// Another workflow, so that neither run replaces the other.
	other := func(status string) map[string]any {
		run := actionRun(2, "main", "cafef00d", status, began, never)
		run["workflow_id"] = "nightly.yaml"

		return run
	}

	for name, s := range map[string]*mainBranchServer{
		"a failure beside a running run": {
			runs: []map[string]any{other("running"), failed},
		},
		"a failure beside a waiting run": {
			runs: []map[string]any{other("waiting"), failed},
		},
		"a failed run with a job still running": {
			runs: []map[string]any{failed},
			jobs: map[string][]map[string]any{"1": {
				{"name": "a", "status": "failure"},
				{"name": "b", "status": "running"},
			}},
		},
		"a failed run with a job still waiting": {
			runs: []map[string]any{failed},
			jobs: map[string][]map[string]any{"1": {
				{"name": "a", "status": "failure"},
				{"name": "b", "status": "waiting"},
			}},
		},
		"a running run whose cut job list shows none going": {
			runs:      []map[string]any{other("running"), failed},
			jobs:      map[string][]map[string]any{"2": {{"name": "a", "status": "success"}}},
			jobsTotal: map[string]int{"2": 500},
		},
		"a waiting run whose jobs all read finished": {
			runs: []map[string]any{other("waiting"), failed},
			jobs: map[string][]map[string]any{"2": {{"name": "a", "status": "success"}}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			row, err := s.start(t).ReadMainBranch(t.Context(), repoA)

			require.NoError(t, err)
			assert.Equal(t, dashboard.MainBranchFailed, row.Status)
			assert.Nil(t, row.FinishedAt)
			assert.Nil(t, row.DurationSeconds)
		})
	}
}
