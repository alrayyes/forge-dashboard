package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A check run GitHub has not started is known to be queued. A pending or
// expected commit status is not: it says nothing about having started (#6297).
func TestListOpenPullRequests_CountsTheQueuedCheckRuns(t *testing.T) {
	t.Parallel()
	rollup := rollupFixture("PENDING",
		map[string]int{"QUEUED": 1, "PENDING": 2, "WAITING": 3, "REQUESTED": 4, "IN_PROGRESS": 5},
		map[string]int{"PENDING": 1, "EXPECTED": 1})

	got := pullRequestFromGraphQLRollup(t, rollup).Checks

	assert.Equal(t, dashboard.CheckCounts{Running: 5, Waiting: 12, Queued: 10}, got)
}
