package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

var ledgerNow = time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)

func closedIssue(forge dashboard.Forge, number int, closedAgo time.Duration) dashboard.ClosedIssue {
	return dashboard.ClosedIssue{
		Forge: forge, Repo: "alrayyes/a", Number: number, Title: "t",
		CreatedAt:   ledgerNow.Add(-closedAgo - time.Hour),
		ClosedAt:    ledgerNow.Add(-closedAgo),
		CloseReason: dashboard.CloseCompleted,
	}
}

func closedNumbers(items []dashboard.ClosedIssue) []int {
	out := make([]int, 0, len(items))
	for _, it := range items {
		out = append(out, it.Number)
	}

	return out
}

func TestClosedIssues_AnEmptyLedgerListsNothing(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues

	assert.Empty(t, l.List(ledgerNow))
}

func TestClosedIssues_ListsWhatWasRecordedNewestCloseFirst(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 1, 5*time.Hour), closedIssue(dashboard.ForgeGitHub, 2, time.Hour))

	assert.Equal(t, []int{2, 1}, closedNumbers(l.List(ledgerNow)))
}

func TestClosedIssues_KeepsEachIssuesOwnCloseTime(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	issue := closedIssue(dashboard.ForgeGitHub, 1, 3*time.Hour)
	l.Record(issue)

	assert.Equal(t, issue.ClosedAt, l.List(ledgerNow)[0].ClosedAt)
}

func TestClosedIssues_DropsAnIssueClosedBeforeTheWindow(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 1, dashboard.ClosedIssueWindow+time.Hour))

	assert.Empty(t, l.List(ledgerNow))
}

func TestClosedIssues_KeepsAnIssueClosedInsideTheWindow(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 1, dashboard.ClosedIssueWindow-time.Hour))

	assert.Len(t, l.List(ledgerNow), 1)
}

func TestClosedIssues_PrunesWhatAgedOutLaterOn(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 1, dashboard.ClosedIssueWindow-time.Hour))

	assert.Empty(t, l.List(ledgerNow.Add(2*time.Hour)))
}

func TestClosedIssues_AnIssueClosedAgainUsesItsLatestClose(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 1, 48*time.Hour))
	again := closedIssue(dashboard.ForgeGitHub, 1, time.Hour)
	l.Record(again)

	assert.Equal(t, []time.Time{again.ClosedAt}, closeTimes(l.List(ledgerNow)))
}

func TestClosedIssues_AnOlderReadDoesNotReplaceALaterClose(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	later := closedIssue(dashboard.ForgeGitHub, 1, time.Hour)
	l.Record(later)
	l.Record(closedIssue(dashboard.ForgeGitHub, 1, 48*time.Hour))

	assert.Equal(t, []time.Time{later.ClosedAt}, closeTimes(l.List(ledgerNow)))
}

func TestClosedIssues_AReopenedIssueLeavesTheLedger(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 1, time.Hour))
	l.Reopened(dashboard.ForgeGitHub, "alrayyes/a", 1)

	assert.Empty(t, l.List(ledgerNow))
}

func TestClosedIssues_TheSameNumberOnAnotherForgeIsAnotherIssue(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 1, time.Hour), closedIssue(dashboard.ForgeForgejo, 1, 2*time.Hour))

	assert.Len(t, l.List(ledgerNow), 2)
}

func TestClosedIssues_NothingReadYetHasNoCursor(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues

	_, ok := l.Since(dashboard.ForgeGitHub, ledgerNow)

	assert.False(t, ok)
}

func TestClosedIssues_TheNextReadStartsAtTheLatestCloseSeen(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	latest := closedIssue(dashboard.ForgeGitHub, 2, time.Hour)
	l.Record(closedIssue(dashboard.ForgeGitHub, 1, 5*time.Hour), latest)

	since, _ := l.Since(dashboard.ForgeGitHub, ledgerNow)

	assert.Equal(t, latest.ClosedAt, since)
}

func TestClosedIssues_AForgesCursorIgnoresTheOtherForge(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeForgejo, 1, time.Hour))

	_, ok := l.Since(dashboard.ForgeGitHub, ledgerNow)

	assert.False(t, ok)
}

func TestClosedIssues_AReadThatFoundNothingStillMovesTheCursor(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Filled(dashboard.ForgeGitHub, ledgerNow)

	since, _ := l.Since(dashboard.ForgeGitHub, ledgerNow)

	assert.Equal(t, ledgerNow, since)
}

func TestClosedIssues_ACursorOlderThanTheWindowIsHeldAtItsEdge(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Filled(dashboard.ForgeGitHub, ledgerNow)

	since, _ := l.Since(dashboard.ForgeGitHub, ledgerNow.Add(100*24*time.Hour))

	assert.Equal(t, ledgerNow.Add(10*24*time.Hour), since)
}

func TestClosedIssues_PruneDropsWhatAgedOutWithoutAListing(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 1, time.Hour))
	l.Prune(ledgerNow.Add(100 * 24 * time.Hour))

	assert.Empty(t, l.List(ledgerNow))
}

func TestClosedIssues_AnIssueWithNoLabelsKeepsAnEmptyList(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	issue := closedIssue(dashboard.ForgeGitHub, 1, time.Hour)
	issue.Labels = nil
	l.Record(issue)

	assert.NotNil(t, l.List(ledgerNow)[0].Labels)
}

func closeTimes(items []dashboard.ClosedIssue) []time.Time {
	out := make([]time.Time, 0, len(items))
	for _, it := range items {
		out = append(out, it.ClosedAt)
	}

	return out
}

func TestClosedIssues_AFreshLedgerIsNotFilling(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues

	assert.False(t, l.IsFilling())
}

func TestClosedIssues_AForgeBeingFirstReadIsFilling(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Filling(dashboard.ForgeGitHub)

	assert.True(t, l.IsFilling())
}

func TestClosedIssues_AReadFinishedIsNoLongerFilling(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Filling(dashboard.ForgeGitHub)
	l.Filled(dashboard.ForgeGitHub, ledgerNow)

	assert.False(t, l.IsFilling())
}
