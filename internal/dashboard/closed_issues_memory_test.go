package dashboard_test

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

func TestClosedIssues_MemoryOwnersCountsIssuesAndTheirText(t *testing.T) {
	t.Parallel()

	var ledger dashboard.ClosedIssues
	big := closedIssue(dashboard.ForgeGitHub, 1, 0)
	big.Title = string(make([]byte, 5000))
	ledger.Record(big, closedIssue(dashboard.ForgeGitHub, 2, 0))

	owners := ledger.MemoryOwners()

	if assert.Len(t, owners, 1) {
		assert.Equal(t, "closed_issues", owners[0].Name)
		assert.Equal(t, 2, owners[0].Entries)
		assert.GreaterOrEqual(t, owners[0].Bytes, int64(5000))
		assert.True(t, owners[0].Approximate)
	}
}

func TestClosedIssues_MemoryOwnersOfNilIsEmpty(t *testing.T) {
	t.Parallel()

	var ledger *dashboard.ClosedIssues

	assert.Empty(t, ledger.MemoryOwners())
}
