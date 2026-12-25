package api

import (
	"encoding/json"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The failed icon on a menu pill turns while something it counts is still
// going, so the server says how many of the failed ones have a check running or
// waiting (#8599). It is a fact beside the parts, not a part of the total.
func TestBuildNavCounts_FailedRunningCountsFailuresStillGoing(t *testing.T) {
	t.Parallel()

	with := func(ci dashboard.CIStatus, checks dashboard.CheckCounts) pullRequestView {
		var v pullRequestView
		v.CI, v.Checks = ci, checks

		return v
	}
	held := with(dashboard.CIFailure, dashboard.CheckCounts{Waiting: 1})
	held.AwaitingWorkflowApproval, held.FailingOnlyForApproval = true, true

	counts := buildNavCounts([]pullRequestView{
		with(dashboard.CIFailure, dashboard.CheckCounts{Failed: 1, Running: 1}),
		with(dashboard.CIFailure, dashboard.CheckCounts{Failed: 1, Waiting: 2}),
		with(dashboard.CIFailure, dashboard.CheckCounts{Failed: 1, Passed: 2}),
		with(dashboard.CIPending, dashboard.CheckCounts{Running: 1}),
		held,
	}).PullRequests

	assert.Equal(t, 3, counts.Failed)
	assert.Equal(t, 2, counts.FailedRunning)
}

// Left out when there is nothing to say, so a reader of the old shape sees no
// change.
func TestBuildNavCounts_FailedRunningIsLeftOutAtZero(t *testing.T) {
	t.Parallel()

	var failed pullRequestView
	failed.CI = dashboard.CIFailure

	raw, err := json.Marshal(buildNavCounts([]pullRequestView{failed}))
	require.NoError(t, err)
	assert.NotContains(t, string(raw), "failedRunning")
}
