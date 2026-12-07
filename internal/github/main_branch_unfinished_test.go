package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A failure outranks a running check in the status, so the status alone does
// not say the pipeline is over.
func TestFetch_ABranchWithAnythingLeftToRunHasNoFinishTime(t *testing.T) {
	t.Parallel()

	failed := checkRun("test", "FAILURE", "2026-10-10T09:01:00Z", "2026-10-10T09:02:00Z")
	for name, tc := range map[string]struct {
		state  string
		counts map[string]int
		want   dashboard.MainBranchStatus
	}{
		"a failure beside a running check":   {"FAILURE", map[string]int{"FAILURE": 1, "IN_PROGRESS": 1}, dashboard.MainBranchFailed},
		"a failure beside a waiting check":   {"FAILURE", map[string]int{"FAILURE": 1, "QUEUED": 1}, dashboard.MainBranchFailed},
		"a pending rollup no count explains": {"PENDING", map[string]int{"SUCCESS": 1}, dashboard.MainBranchRunning},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			row, _ := tokenFetchWith(t, branchRef(rollupOf(tc.state, tc.counts, failed)))

			assert.Equal(t, tc.want, row.Status)
			assert.Nil(t, row.FinishedAt)
			assert.Nil(t, row.DurationSeconds)
		})
	}
}
