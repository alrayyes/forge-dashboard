package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A queued member hasn't merged, so nothing above it may be retargeted.
func TestStackMerger_AQueuedMemberStopsTheJobWithoutRetargeting(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.mergeErr = dashboard.ErrMergeQueued

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, []string{"merge #1@sha"}, forge.calls)
	assert.Equal(t, dashboard.MergeStackFailed, job.Status)
	assert.Contains(t, job.Message, "#1 was added to the merge queue")
}
