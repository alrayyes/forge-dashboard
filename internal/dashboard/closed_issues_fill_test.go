package dashboard_test

import (
	"context"
	"errors"
	"slices"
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
	repos := []string{"alrayyes/a"}
	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, repos, ledgerNow))
	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, repos, ledgerNow.Add(5*time.Minute)))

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

func fillTwice(t *testing.T, first, second []string) *fakeClosedReader {
	t.Helper()

	var l dashboard.ClosedIssues
	r := &fakeClosedReader{}
	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, first, ledgerNow))
	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, second, ledgerNow.Add(5*time.Minute)))

	return r
}

func TestFillClosedIssues_ARepoAddedLaterIsReadFromTheWindowsStart(t *testing.T) {
	t.Parallel()

	r := fillTwice(t, []string{"alrayyes/a"}, []string{"alrayyes/a", "alrayyes/b"})

	assert.Equal(t, ledgerNow.Add(5*time.Minute).Add(-dashboard.ClosedIssueWindow), r.since[len(r.since)-1])
}

func TestFillClosedIssues_ARepoAddedLaterIsReadOnItsOwn(t *testing.T) {
	t.Parallel()

	r := fillTwice(t, []string{"alrayyes/a"}, []string{"alrayyes/a", "alrayyes/b"})

	assert.Equal(t, []string{"alrayyes/b"}, r.repos[len(r.repos)-1])
}

func TestFillClosedIssues_ARepoAlreadyReadIsNotReadFromTheWindowsStartAgain(t *testing.T) {
	t.Parallel()

	r := fillTwice(t, []string{"alrayyes/a"}, []string{"alrayyes/a", "alrayyes/b"})

	assert.Equal(t, []string{"alrayyes/a"}, r.repos[1])
}

func TestFillClosedIssues_ARepoWhoseFirstReadFailedIsReadFromTheWindowsStartNextTime(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	r := &fakeClosedReader{err: errors.New("down")}
	require.Error(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, []string{"alrayyes/a"}, ledgerNow))
	r.err = nil
	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, []string{"alrayyes/a"}, ledgerNow.Add(time.Minute)))

	assert.Equal(t, ledgerNow.Add(time.Minute).Add(-dashboard.ClosedIssueWindow), r.since[1])
}

func openIssue(number int, updatedAgo time.Duration) dashboard.Issue {
	return dashboard.Issue{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: number, UpdatedAt: ledgerNow.Add(-updatedAgo)}
}

func TestClosedIssues_DropReopened_AnIssueOpenAndUpdatedSinceItsCloseLeaves(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 3, 48*time.Hour))

	l.DropReopened([]dashboard.Issue{openIssue(3, 24*time.Hour)})

	assert.Empty(t, l.List(ledgerNow))
}

func TestClosedIssues_DropReopened_AnOpenIssueNotUpdatedSinceItsCloseStays(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 3, 24*time.Hour))

	l.DropReopened([]dashboard.Issue{openIssue(3, 48*time.Hour)})

	assert.Equal(t, []int{3}, closedNumbers(l.List(ledgerNow)))
}

func TestClosedIssues_DropReopened_AnIssueNotOpenStays(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 3, 48*time.Hour))

	l.DropReopened([]dashboard.Issue{openIssue(9, time.Hour)})

	assert.Equal(t, []int{3}, closedNumbers(l.List(ledgerNow)))
}

// failsFor reads fine except for the repos it names.
type failsFor struct {
	fakeClosedReader

	bad string
}

func (f *failsFor) ReadClosedIssues(ctx context.Context, repos []string, since time.Time) ([]dashboard.ClosedIssue, error) {
	if slices.Contains(repos, f.bad) {
		f.since = append(f.since, since)
		f.repos = append(f.repos, repos)

		return nil, errors.New("down")
	}

	return f.fakeClosedReader.ReadClosedIssues(ctx, repos, since)
}

func failedNewRepoFill(t *testing.T) *dashboard.ClosedIssues {
	t.Helper()

	var l dashboard.ClosedIssues
	r := &failsFor{bad: "alrayyes/b"}
	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, []string{"alrayyes/a"}, ledgerNow))
	require.Error(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, []string{"alrayyes/a", "alrayyes/b"}, ledgerNow.Add(5*time.Minute)))

	return &l
}

func TestFillClosedIssues_AFailedNewRepoReadLeavesTheCursorWhereItWas(t *testing.T) {
	t.Parallel()

	l := failedNewRepoFill(t)

	since, _ := l.Since(dashboard.ForgeGitHub, ledgerNow.Add(5*time.Minute))
	assert.Equal(t, ledgerNow, since)
}

func TestFillClosedIssues_AFailedNewRepoIsStillUnread(t *testing.T) {
	t.Parallel()

	l := failedNewRepoFill(t)

	assert.Equal(t, []string{"alrayyes/b"}, l.Unread(dashboard.ForgeGitHub, []string{"alrayyes/a", "alrayyes/b"}))
}

func TestFillClosedIssues_NoKnownRepoMeansNoReadForThem(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	r := &fakeClosedReader{}
	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, []string{"alrayyes/a"}, ledgerNow))
	l.Filled(dashboard.ForgeGitHub, ledgerNow)
	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, []string{"alrayyes/z"}, ledgerNow.Add(time.Minute)))

	assert.Len(t, r.repos, 2)
}

func TestClosedIssues_MarkRead_ARepoMarkedIsNoLongerUnread(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.MarkRead(dashboard.ForgeGitHub, []string{"alrayyes/a"})

	assert.Equal(t, []string{"alrayyes/b"}, l.Unread(dashboard.ForgeGitHub, []string{"alrayyes/a", "alrayyes/b"}))
}

func TestClosedIssues_DropReopened_TheSameNumberInAnotherRepoStays(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	l.Record(closedIssue(dashboard.ForgeGitHub, 3, 48*time.Hour))
	other := openIssue(3, time.Hour)
	other.Repo = "alrayyes/other"

	l.DropReopened([]dashboard.Issue{other})

	assert.Equal(t, []int{3}, closedNumbers(l.List(ledgerNow)))
}

func manyRepos(n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = "alrayyes/r" + string(rune('a'+i))
	}

	return out
}

func lateFailure(t *testing.T) (*dashboard.ClosedIssues, []string) {
	t.Helper()

	var l dashboard.ClosedIssues
	repos := manyRepos(25)
	r := &failsFor{bad: repos[24]}
	r.issues = []dashboard.ClosedIssue{closedIssue(dashboard.ForgeGitHub, 1, time.Hour)}
	require.Error(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, repos, ledgerNow))

	return &l, repos
}

func TestFillClosedIssues_AFailureLateInTheFirstReadKeepsTheReposAlreadyRead(t *testing.T) {
	t.Parallel()

	l, repos := lateFailure(t)

	assert.Equal(t, repos[20:], l.Unread(dashboard.ForgeGitHub, repos))
}

func TestFillClosedIssues_AFailureLateInTheFirstReadKeepsTheirIssues(t *testing.T) {
	t.Parallel()

	l, _ := lateFailure(t)

	assert.Equal(t, []int{1}, closedNumbers(l.List(ledgerNow)))
}

func TestFillClosedIssues_TheRetryRereadsFinishedReposFromTheFirstTryEvenWhenTheyHadNoCloses(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	repos := manyRepos(25)
	r := &failsFor{bad: repos[24]}
	require.Error(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, repos, ledgerNow))
	r.bad = ""
	r.since, r.repos = nil, nil
	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, repos, ledgerNow.Add(5*time.Minute)))

	assert.Equal(t, ledgerNow.Add(-dashboard.ClosedIssueOverlap), r.since[0])
}

func TestFillClosedIssues_AFirstReadOfManyReposReadsRecentClosesOfAllFirst(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	repos := manyRepos(25)
	r := &fakeClosedReader{}

	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, repos, ledgerNow))

	assert.Equal(t, repos, r.repos[0])
	assert.Equal(t, ledgerNow.Add(-dashboard.ClosedIssueRecent), r.since[0])
}

func TestFillClosedIssues_AFirstReadOfManyReposStillReadsTheWholeWindowAfterwards(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	r := &fakeClosedReader{}

	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, manyRepos(25), ledgerNow))

	assert.Equal(t, ledgerNow.Add(-dashboard.ClosedIssueWindow), r.since[1])
}

func TestFillClosedIssues_AFirstReadOfFewReposNeedsNoRecentReadFirst(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	r := &fakeClosedReader{}

	require.NoError(t, dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, manyRepos(10), ledgerNow))

	assert.Len(t, r.since, 1)
}

func TestFillClosedIssues_AFailedRecentReadDoesNotStopTheFill(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedIssues
	repos := manyRepos(25)
	r := &failsFor{bad: repos[24]}
	r.issues = []dashboard.ClosedIssue{closedIssue(dashboard.ForgeGitHub, 1, time.Hour)}

	_ = dashboard.FillClosedIssues(t.Context(), &l, r, dashboard.ForgeGitHub, repos, ledgerNow)

	assert.Equal(t, repos[20:], l.Unread(dashboard.ForgeGitHub, repos))
}
