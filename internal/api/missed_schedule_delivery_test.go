package api_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMainBranches_ADeliveredRunEndsTheMissedLine(t *testing.T) {
	t.Parallel()

	for _, conclusion := range []string{"failure", "success"} {
		t.Run(conclusion, func(t *testing.T) {
			t.Parallel()
			s := newScheduledServer(t)
			s.missed()
			s.schedule(dashboard.WorkflowActive, true)
			s.lastRead(41, day(21, 2), day(23, 9))
			require.Len(t, s.missed(), 1)

			// The delivery arrives before the next collection reads the run.
			s.finished("42", conclusion)

			assert.Empty(t, s.missed())
		})
	}
}
