package github

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// GitHub can go on calling an approved run held for a moment.
func TestApprovalOf_AnApprovedRun_IsNotListedAgain(t *testing.T) {
	t.Parallel()
	c := NewClient("token", "")
	stillHeld := heldAnswer{held: true, checks: []dashboard.Check{{RunID: 9, Name: "ci"}}}
	c.requiredChecks.storeRuns("abc", stillHeld, time.Now())
	require.NotNil(t, c.approvalOf(t.Context(), "o", "r", "abc"))

	c.requiredChecks.noteApproved(9)
	c.requiredChecks.storeRuns("abc", stillHeld, time.Now())

	assert.Nil(t, c.approvalOf(t.Context(), "o", "r", "abc"))
}
