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

type fakePullReader struct {
	since  []time.Time
	got    []dashboard.ClosedPullRequest
	err    error
	during func()
}

func (f *fakePullReader) ReadClosedPullRequests(_ context.Context, _ []string, since time.Time) ([]dashboard.ClosedPullRequest, error) {
	f.since = append(f.since, since)
	if f.during != nil {
		f.during()
	}

	return f.got, f.err
}

func closedPull(number int, closed time.Time) dashboard.ClosedPullRequest {
	return dashboard.ClosedPullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: number, Title: "t",
		CreatedAt: closed.Add(-time.Hour), ClosedAt: closed,
	}
}

func pullNumbers(items []dashboard.ClosedPullRequest) []int {
	out := []int{}
	for _, i := range items {
		out = append(out, i.Number)
	}

	return out
}

func TestClosedPullRequests_FirstFillReadsTheWindowAndSaysFilling(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	var l dashboard.ClosedPullRequests
	r := &fakePullReader{got: []dashboard.ClosedPullRequest{
		closedPull(1, now.Add(-time.Hour)),
		closedPull(2, now.Add(-91*24*time.Hour)),
	}}
	r.during = func() { assert.True(t, l.IsFilling()) }

	require.NoError(t, dashboard.FillClosedPullRequests(t.Context(), &l, r, dashboard.ForgeGitHub, []string{"o/a"}, now))

	assert.False(t, l.IsFilling())
	assert.Equal(t, []time.Time{now.Add(-dashboard.ClosedIssueWindow)}, r.since)
	got := l.List(now)
	assert.Equal(t, []int{1}, pullNumbers(got))
	assert.NotNil(t, got[0].Labels)
}

func TestClosedPullRequests_AFailedReadAsksTheSameSpanAgain(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	var l dashboard.ClosedPullRequests
	r := &fakePullReader{}
	fill := func(at time.Time) error {
		return dashboard.FillClosedPullRequests(t.Context(), &l, r, dashboard.ForgeGitHub, []string{"o/a"}, at)
	}
	require.NoError(t, fill(now))

	r.err = errors.New("down")
	require.Error(t, fill(now.Add(15*time.Minute)))
	r.err = nil
	require.NoError(t, fill(now.Add(30*time.Minute)))

	require.Len(t, r.since, 3)
	assert.Equal(t, r.since[1], r.since[2])
}

func TestClosedPullRequests_ADeliveryIsKeptWithoutMovingWhereTheNextReadStarts(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	var l dashboard.ClosedPullRequests
	l.Filled(dashboard.ForgeGitHub, now.Add(-time.Hour))
	delivered := closedPull(3, now)

	l.ApplyDelivery(&dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/a", ClosedPullRequest: &delivered})

	assert.Equal(t, []int{3}, pullNumbers(l.List(now)))
	since, _ := l.Since(dashboard.ForgeGitHub, now)
	assert.Equal(t, now.Add(-time.Hour), since)
}

func TestClosedPullRequests_AReopenedDeliveryTakesItOffTheList(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	var l dashboard.ClosedPullRequests
	l.Record(closedPull(3, now))

	l.ApplyDelivery(&dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/a", Facts: []dashboard.Fact{
		{Kind: dashboard.FactPullRequestReopened, Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 3},
	}})

	assert.Empty(t, l.List(now))
}

func TestClosedPullRequests_OneOpenAgainAfterItClosedIsDropped(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	var l dashboard.ClosedPullRequests
	l.Record(closedPull(1, now), closedPull(2, now))

	l.DropReopened([]dashboard.PullRequest{
		{Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 1, UpdatedAt: now.Add(time.Minute)},
		{Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 2, UpdatedAt: now.Add(-time.Minute)},
	})

	assert.Equal(t, []int{2}, pullNumbers(l.List(now)))
}

func TestClosedPullRequests_ClosesAtOneTimeListInAFixedOrder(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	var l dashboard.ClosedPullRequests
	for n := 1; n <= 20; n++ {
		l.Record(closedPull(n, now))
	}

	want := []int{}
	for n := 1; n <= 20; n++ {
		want = append(want, n)
	}
	assert.Equal(t, want, pullNumbers(l.List(now)))
}

func TestClosedPullRequests_ReportsItsSizeAsAMemoryOwner(t *testing.T) {
	t.Parallel()

	var l dashboard.ClosedPullRequests
	l.Record(closedPull(1, time.Now()))

	got := l.MemoryOwners()

	require.Len(t, got, 1)
	assert.Equal(t, "closed_pull_requests", got[0].Name)
	assert.Equal(t, 1, got[0].Entries)
	assert.Positive(t, got[0].Bytes)
}
