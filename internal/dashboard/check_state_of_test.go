package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// One mapping grades a check's status and conclusion words, whether a read of
// GitHub or a delivery named them: a read and a partial list from facts must
// never disagree on what a check is.
func TestCheckStateOf_GradesAStatusAndConclusionPair(t *testing.T) {
	t.Parallel()
	cases := []struct {
		status, conclusion string
		want               dashboard.CheckState
	}{
		{"in_progress", "", dashboard.CheckRunning},
		{"queued", "", dashboard.CheckQueued},
		{"waiting", "", dashboard.CheckQueued},
		{"pending", "", dashboard.CheckQueued},
		{"requested", "", dashboard.CheckQueued},
		{"brand_new_status", "", dashboard.CheckUnknown},
		{"completed", "success", dashboard.CheckSuccess},
		{"completed", "neutral", dashboard.CheckSuccess},
		{"completed", "skipped", dashboard.CheckSkipped},
		{"completed", "cancelled", dashboard.CheckCancelled},
		{"completed", "timed_out", dashboard.CheckTimedOut},
		{"completed", "action_required", dashboard.CheckAwaitingApproval},
		{"completed", "failure", dashboard.CheckFailure},
		{"completed", "stale", dashboard.CheckFailure},
		{"completed", "startup_failure", dashboard.CheckFailure},
		{"completed", "brand_new", dashboard.CheckUnknown},
		{"completed", "", dashboard.CheckUnknown},
	}
	for _, c := range cases {
		t.Run(c.status+"/"+c.conclusion, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, c.want, dashboard.CheckStateOf(c.status, c.conclusion))
		})
	}
}
