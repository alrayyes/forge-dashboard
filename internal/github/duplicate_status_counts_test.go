package github

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// runNode is the check run named "check" the cases put a status beside.
func runNode(status, conclusion string) branchContext {
	return branchContext{Typename: "CheckRun", Name: "check", Status: status, Conclusion: conclusion}
}

func statusNode(context, state string) branchContext {
	return branchContext{Typename: "StatusContext", Context: context, State: state}
}

// rollupWith is a rollup counting runs and statuses, with the repeats among
// nodes noted on it the way dropDuplicateStatuses does.
func rollupWith(runs, statuses map[string]int, nodes ...branchContext) *statusCheckRollup {
	r := rollupOf(runs)
	for state, n := range statuses {
		r.Contexts.StatusContextCountsByState = append(r.Contexts.StatusContextCountsByState, stateCount{State: state, Count: n})
	}
	r.Contexts.Nodes = nodes
	r.duplicates = duplicatesIn(nodes)

	return r
}

// The panel lists a commit status that says what a check run of the same name
// says once, so the row's counts leave it out too (#5167).
func TestCheckCounts_AStatusThatDuplicatesACheckRunIsCountedOnce(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name   string
		rollup *statusCheckRollup
		want   dashboard.CheckCounts
	}{
		{
			name: "same name and outcome",
			rollup: rollupWith(map[string]int{"SUCCESS": 1}, map[string]int{"SUCCESS": 1},
				runNode("COMPLETED", "SUCCESS"), statusNode("check", "SUCCESS")),
			want: dashboard.CheckCounts{Passed: 1},
		},
		{
			name: "same name, different outcome",
			rollup: rollupWith(map[string]int{"SUCCESS": 1}, map[string]int{"FAILURE": 1},
				runNode("COMPLETED", "SUCCESS"), statusNode("check", "FAILURE")),
			want: dashboard.CheckCounts{Passed: 1, Failed: 1},
		},
		{
			name: "different name",
			rollup: rollupWith(map[string]int{"SUCCESS": 1}, map[string]int{"SUCCESS": 1},
				runNode("COMPLETED", "SUCCESS"), statusNode("deploy", "SUCCESS")),
			want: dashboard.CheckCounts{Passed: 2},
		},
		{
			name:   "no nodes read leaves the counts as the rollup gave them",
			rollup: rollupWith(map[string]int{"SUCCESS": 1}, map[string]int{"SUCCESS": 1}),
			want:   dashboard.CheckCounts{Passed: 2},
		},
		{
			name: "a pending status beside a running run of the same name",
			rollup: rollupWith(map[string]int{"IN_PROGRESS": 1}, map[string]int{"PENDING": 1},
				runNode("IN_PROGRESS", ""), statusNode("check", "PENDING")),
			want: dashboard.CheckCounts{Running: 1},
		},
		{
			name: "an errored status beside a failed run of the same name",
			rollup: rollupWith(map[string]int{"FAILURE": 1}, map[string]int{"ERROR": 1},
				runNode("COMPLETED", "FAILURE"), statusNode("check", "ERROR")),
			want: dashboard.CheckCounts{Failed: 1},
		},
		{
			name: "more repeats read than the rollup counts never goes below none",
			rollup: rollupWith(map[string]int{"SUCCESS": 1}, map[string]int{"SUCCESS": 1},
				runNode("COMPLETED", "SUCCESS"), statusNode("check", "SUCCESS"), statusNode("check", "SUCCESS")),
			want: dashboard.CheckCounts{Passed: 1},
		},
		{
			name: "a repeat past the nodes read stays counted twice",
			rollup: rollupWith(map[string]int{"SUCCESS": 200}, map[string]int{"SUCCESS": 1},
				runNode("COMPLETED", "SUCCESS")),
			want: dashboard.CheckCounts{Passed: 201},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tt.want, tt.rollup.checkCounts())
		})
	}
}

// A default branch lists every status, so its counts keep the repeat too, and
// the numbers add up to the jobs listed.
func TestBranchCheckCounts_AStatusThatRepeatsACheckRunIsListedAndCounted(t *testing.T) {
	t.Parallel()
	rollup := rollupWith(map[string]int{"SUCCESS": 1}, map[string]int{"SUCCESS": 1},
		runNode("COMPLETED", "SUCCESS"), statusNode("check", "SUCCESS"))

	listed := 0
	for _, run := range branchRuns(rollup) {
		listed += len(run.Checks)
	}

	assert.Equal(t, 2, listed)
	assert.Equal(t, dashboard.CheckCounts{Passed: 2}, branchCheckCounts(rollup, dashboard.MainBranchPassed))
}
