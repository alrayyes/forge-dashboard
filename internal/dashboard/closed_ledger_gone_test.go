package dashboard_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// goneDelivery is what a delivery says of item 1 of alrayyes/a: gone when
// it was deleted or transferred away.
func goneDelivery(row dashboard.ItemKindRow, gone bool) *dashboard.RepoChange {
	return &dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a",
		Item: &dashboard.ItemDelivery{Row: row, Number: 1, Gone: gone},
	}
}

func TestClosedIssues_ADeliveredGoneIssueLeavesTheLedger(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 1, time.Hour), closedIssue(dashboard.ForgeGitHub, 2, time.Hour))

	l.ApplyDelivery(goneDelivery(dashboard.ItemIssueRow, true))

	assert.Equal(t, []int{2}, closedNumbers(l.List(ledgerNow)))
}

func TestClosedIssues_ADeliveryThatDoesNotSayAnIssueIsGoneKeepsIt(t *testing.T) {
	t.Parallel()

	for name, change := range map[string]*dashboard.RepoChange{
		"no change":            nil,
		"no item":              {Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"},
		"an issue still there": goneDelivery(dashboard.ItemIssueRow, false),
		"a pull request":       goneDelivery(dashboard.ItemPullRequest, true),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			var l dashboard.ClosedIssues
			l.Record(closedIssue(dashboard.ForgeGitHub, 1, time.Hour))

			l.ApplyDelivery(change)

			assert.Equal(t, []int{1}, closedNumbers(l.List(ledgerNow)))
		})
	}
}

func TestClosedIssues_ANilLedgerIgnoresADelivery(t *testing.T) {
	t.Parallel()

	var l *dashboard.ClosedIssues

	assert.NotPanics(t, func() { l.ApplyDelivery(goneDelivery(dashboard.ItemIssueRow, true)) })
}

// lateReader answers with an issue that was deleted while the read ran.
type lateReader struct{ during func() }

func (r lateReader) ReadClosedIssues(context.Context, []string, time.Time) ([]dashboard.ClosedIssue, error) {
	r.during()

	return []dashboard.ClosedIssue{closedIssue(dashboard.ForgeGitHub, 1, time.Hour)}, nil
}

func TestClosedIssues_AReadThatOverlapsTheDeletionDoesNotBringItBack(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	reader := lateReader{during: func() { l.ApplyDelivery(goneDelivery(dashboard.ItemIssueRow, true)) }}

	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, reader, dashboard.ForgeGitHub, []string{"alrayyes/a"}, ledgerNow))

	assert.Empty(t, l.List(ledgerNow))
}
