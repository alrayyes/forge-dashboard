package dashboard_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeClosedReader struct {
	issues []dashboard.ClosedIssue
	err    error
	since  []time.Time
	repos  [][]string
}

func (f *fakeClosedReader) ReadClosedIssues(_ context.Context, repos []string, since time.Time) ([]dashboard.ClosedIssue, error) {
	f.since = append(f.since, since)
	f.repos = append(f.repos, repos)

	return f.issues, f.err
}

func TestFillClosedIssues_TheFirstReadAsksForTheWholeWindow(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	r := &fakeClosedReader{}

	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, []string{"alrayyes/a"}, ledgerNow))

	assert.Equal(t, ledgerNow.Add(-dashboard.ClosedIssueWindow), r.since[0])
}

func TestFillClosedIssues_TheSecondReadDoesNotAskForTheWholeWindowAgain(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	r := &fakeClosedReader{}
	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, nil, ledgerNow))
	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, nil, ledgerNow.Add(5*time.Minute)))

	assert.Equal(t, ledgerNow.Add(-dashboard.ClosedIssueOverlap), r.since[1])
}

func TestFillClosedIssues_RecordsWhatTheReaderFound(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	r := &fakeClosedReader{issues: []dashboard.ClosedIssue{closedIssue(dashboard.ForgeGitHub, 7, time.Hour)}}

	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, nil, ledgerNow))

	assert.Equal(t, []int{7}, closedNumbers(l.List(ledgerNow)))
}

func TestFillClosedIssues_AFinishedFirstReadIsNoLongerFilling(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues

	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, &fakeClosedReader{}, dashboard.ForgeGitHub, nil, ledgerNow))

	assert.False(t, l.IsFilling())
}

func TestFillClosedIssues_AFailedFirstReadStaysFilling(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues

	_ = dashboard.FillClosedIssues(t.Context(), &l, &fakeClosedReader{err: errors.New("down")}, dashboard.ForgeGitHub, nil, ledgerNow)

	assert.True(t, l.IsFilling())
}

func TestFillClosedIssues_AFailedReadReturnsItsError(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	boom := errors.New("down")

	err := dashboard.FillClosedIssues(t.Context(), &l, &fakeClosedReader{err: boom}, dashboard.ForgeGitHub, nil, ledgerNow)

	assert.ErrorIs(t, err, boom)
}

func TestFillClosedIssues_AFailedReadDoesNotMoveTheCursor(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	_ = dashboard.FillClosedIssues(t.Context(), &l, &fakeClosedReader{err: errors.New("down")}, dashboard.ForgeGitHub, nil, ledgerNow)

	_, ok := l.Since(dashboard.ForgeGitHub, ledgerNow)

	assert.False(t, ok)
}

func TestFillClosedIssues_TheReaderIsToldWhichRepositories(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	r := &fakeClosedReader{}

	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, []string{"alrayyes/a", "alrayyes/b"}, ledgerNow))

	assert.Equal(t, []string{"alrayyes/a", "alrayyes/b"}, r.repos[0])
}
