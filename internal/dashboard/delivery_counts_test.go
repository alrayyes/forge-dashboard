package dashboard_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func countsSource() *forgettingSource {
	src := shownRepoSource()
	src.result.Repos[0].Stars, src.result.Repos[0].Forks = 4, 2

	return src
}

func countsChange(repo string, stars, forks *int) dashboard.RepoChange {
	return dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: repo,
		Counts: &dashboard.RepoCounts{Stars: stars, Forks: forks},
	}
}

func shownCounts(t *testing.T, agg *dashboard.Aggregator) [2]int {
	t.Helper()

	repos := agg.Get().Repos
	require.Len(t, repos, 1)

	return [2]int{repos[0].Stars, repos[0].Forks}
}

// A delivery's counts go on the row at once and ask for no read: a scoped read
// doesn't list repositories, so it couldn't answer for them anyway.
func TestAggregator_Delivered_PutsTheStatedCountsOnTheRow(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		stars, forks *int
		want         [2]int
	}{
		"both":                  {new(5), new(3), [2]int{5, 3}},
		"only forks":            {nil, new(3), [2]int{4, 3}},
		"the last star removed": {new(0), nil, [2]int{0, 2}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			agg := dashboard.NewAggregator([]dashboard.Source{countsSource()})
			agg.Refresh(t.Context())
			updates, unsubscribe := agg.Subscribe()
			defer unsubscribe()

			assert.False(t, agg.Delivered(countsChange("o/r", tc.stars, tc.forks)))

			assert.Equal(t, tc.want, shownCounts(t, agg))
			require.Len(t, updates, 1, "the stream is told")
		})
	}
}

// A repository the board doesn't list gets no read for a star either.
func TestAggregator_Delivered_CountsOfAnUnlistedRepositoryAskForNoRead(t *testing.T) {
	t.Parallel()
	agg := dashboard.NewAggregator([]dashboard.Source{countsSource()})
	agg.Refresh(t.Context())

	assert.False(t, agg.Delivered(countsChange("o/unseen", new(9), nil)))
	assert.Equal(t, [2]int{4, 2}, shownCounts(t, agg))
}

// countsHeldSource holds a read open until released, once armed.
type countsHeldSource struct {
	*forgettingSource

	started, release chan struct{}
}

func (s *countsHeldSource) Fetch(ctx context.Context) dashboard.Result {
	res := s.forgettingSource.Fetch(ctx)
	if s.started != nil {
		s.started <- struct{}{}
		<-s.release
	}

	return res
}

// A read begun before the delivery may have listed the repository before the
// star, so it doesn't take the count back.
func TestAggregator_Delivered_AnOlderReadKeepsTheStatedCounts(t *testing.T) {
	t.Parallel()
	src := &countsHeldSource{forgettingSource: countsSource()}
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	src.started, src.release = make(chan struct{}), make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		agg.Refresh(t.Context())
	}()
	<-src.started

	agg.Delivered(countsChange("o/r", new(5), nil))
	close(src.release)
	<-done

	assert.Equal(t, [2]int{5, 2}, shownCounts(t, agg))
}

// A read begun after the delivery answers for the counts.
func TestAggregator_Delivered_ALaterReadReplacesTheStatedCounts(t *testing.T) {
	t.Parallel()
	src := countsSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	agg.Delivered(countsChange("o/r", new(5), nil))

	agg.Refresh(t.Context())

	assert.Equal(t, [2]int{4, 2}, shownCounts(t, agg))
}
