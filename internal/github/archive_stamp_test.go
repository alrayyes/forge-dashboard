package github_test

import (
	"slices"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func repoFact(kind dashboard.FactKind, repo string) dashboard.Fact {
	return dashboard.Fact{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: repo}
}

// An archive takes rows off the board, so a repository kept as unchanged would
// have nothing to copy them from.
func TestFetch_Incremental_AnArchiveOrUnarchiveFactReadsTheRepoAgain(t *testing.T) {
	t.Parallel()

	for _, kind := range []dashboard.FactKind{dashboard.FactArchived, dashboard.FactUnarchived} {
		t.Run(string(kind), func(t *testing.T) {
			t.Parallel()

			s := newIncrementalServer(t, "a", "b")
			client := s.client()
			client.Fetch(t.Context())
			s.reset()

			client.Forget(repoFact(kind, "alrayyes/a"))
			result := client.Fetch(dashboard.WithIncremental(t.Context()))

			assert.Equal(t, [][]string{{"a"}}, s.batches)
			assert.Equal(t, []string{"alrayyes/b"}, result.Unchanged)
		})
	}
}

// A refresh already under way when the fact arrives records no stamp for the
// repository either.
func TestFetch_Incremental_AnArchiveFactDuringARefreshIsNotUndone(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	client := s.client()
	s.onListing = func() { client.Forget(repoFact(dashboard.FactUnarchived, "alrayyes/a")) }
	client.Fetch(t.Context())
	s.reset()
	s.onListing = nil

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Equal(t, [][]string{{"a"}}, s.batches)
	assert.Equal(t, []string{"alrayyes/b"}, result.Unchanged)
}

// A proven archive the forge goes on listing is filtered for the settle window,
// and the repository is then read in full rather than kept from a board that no
// longer has its rows.
func TestDelivered_AnArchivedRepoStillListedIsReadInFullAfterTheHold(t *testing.T) {
	t.Parallel()

	const window = 2 * time.Second
	s := newIncrementalServer(t, "a", "b", "c")
	fire := make(chan func(), 1)
	agg := dashboard.NewAggregator([]dashboard.Source{s.client()}, dashboard.WithSettleWindow(window), dashboard.WithDebounceTimer(func(_ time.Duration, f func()) func() bool {
		fire <- f

		return func() bool { return true }
	}))
	deliver := func(kind dashboard.FactKind) bool {
		return agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/b", Facts: []dashboard.Fact{repoFact(kind, "alrayyes/b")}})
	}
	refresh := func() {
		s.reset()
		require.True(t, agg.RefreshDebounced(t.Context()))
		(<-fire)()
	}
	agg.Refresh(t.Context())
	for range 20 {
		deliver(dashboard.FactArchived)
		s.archived["b"] = true
		refresh()
		deliver(dashboard.FactUnarchived)
		s.archived["b"] = false
		refresh()
	}
	require.False(t, deliver(dashboard.FactArchived), "proven, so nothing is fetched")

	refresh()
	// Twice, so the read after the hold is not the sixth pass, which reads all.
	refresh()
	require.Len(t, agg.Get().Repos, 2, "held off while the forge still lists it")
	time.Sleep(window + 100*time.Millisecond)
	refresh()

	assert.Len(t, agg.Get().Repos, 3)
	assert.True(t, slices.ContainsFunc(s.batches, func(b []string) bool { return slices.Contains(b, "b") }), "read in full: %v", s.batches)
}
