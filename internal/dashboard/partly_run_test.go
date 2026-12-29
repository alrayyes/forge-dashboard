package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A check has finished when it ran to an end. A skipped one never ran (#9047).
func TestCheckCounts_HasFinished(t *testing.T) {
	t.Parallel()

	assert.True(t, dashboard.CheckCounts{Passed: 2, Skipped: 1}.HasFinished())
	assert.False(t, dashboard.CheckCounts{Passed: 2, Skipped: 2}.HasFinished())
	assert.False(t, dashboard.CheckCounts{Waiting: 2, Queued: 2}.HasFinished())
}
