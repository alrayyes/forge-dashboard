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

// A run waiting on its concurrency group has a check suite and no check run, so
// neither the status nor the counts mention it.
func TestFetchMainBranch_AnUnfinishedRunWithNoCheckHoldsTheFinishTime(t *testing.T) {
	t.Parallel()

	failed := checkRun("test", "FAILURE", "2026-10-10T09:01:00Z", "2026-10-10T09:02:00Z")
	failed["checkSuite"] = suiteOf("COMPLETED", "FAILURE", workflowRun(1, 1, 7, "ci"))
	rollup := rollupOf("FAILURE", map[string]int{"FAILURE": 1}, failed)
	done := suiteNode("S1", "COMPLETED", "FAILURE", workflowRun(1, 1, 7, "ci"))
	dynamic := workflowRun(2, 1, 3, "Dependabot Updates")
	dynamic["event"] = "dynamic"

	for name, tc := range map[string]struct {
		suite    map[string]any
		finished bool
	}{
		"a run pending on concurrency":      {suiteNode("S2", "PENDING", "", workflowRun(2, 1, 3, "release")), false},
		"a queued run":                      {suiteNode("S2", "QUEUED", "", workflowRun(2, 1, 3, "release")), false},
		"a run in progress":                 {suiteNode("S2", "IN_PROGRESS", "", workflowRun(2, 1, 3, "release")), false},
		"another app's suite, no run":       {suiteNode("S2", "QUEUED", "", nil), true},
		"a completed run":                   {suiteNode("S2", "COMPLETED", "SKIPPED", workflowRun(2, 1, 3, "release")), true},
		"a queued run a newer one replaced": {suiteNode("S2", "QUEUED", "", workflowRun(2, 1, 6, "ci")), true},
		"a Dependabot Updates run":          {suiteNode("S2", "QUEUED", "", dynamic), true},
		// GitHub can still call a suite in progress when its last check's
		// delivery is read, and a passed run's own delivery reads nothing.
		"a suite behind its listed check": {suiteNode("S1", "IN_PROGRESS", "", workflowRun(1, 1, 7, "ci")), true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			row := fetchNewest(t, rollup, []map[string]any{done, tc.suite}, nil)

			assert.Equal(t, dashboard.MainBranchFailed, row.Status)
			assert.Equal(t, tc.finished, row.FinishedAt != nil, "finishedAt")
			assert.Equal(t, tc.finished, row.DurationSeconds != nil, "durationSeconds")
		})
	}
}
