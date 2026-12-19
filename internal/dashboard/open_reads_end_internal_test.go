package dashboard

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A read is not open while its own outcome is applied: if it were, a read begun
// before a removal would keep the hold past the window for one more read.
func TestAggregator_AReadIsNotOpenWhileItsOwnOutcomeIsApplied(t *testing.T) {
	t.Parallel()

	held := func(t *testing.T) *Aggregator {
		t.Helper()
		agg := NewAggregator([]Source{githubSource{}}, WithSettleWindow(time.Nanosecond))
		agg.fetchSeq.Store(5)
		agg.snap.Repos = []Repo{{Forge: ForgeGitHub, FullName: "o/a"}}

		return agg
	}

	t.Run("late read", func(t *testing.T) {
		t.Parallel()
		agg := held(t)
		f := leftBehind(agg, 3)
		agg.MarkSettled(ForgeGitHub, "o/a", 1)
		require.Len(t, agg.settled, 1)

		_, _, _, ok := agg.foldLate(t.Context(), f, sourceResult{asked: true, Health: ForgeHealth{Forge: ForgeGitHub, Reachable: true}})
		require.True(t, ok)
		assert.Empty(t, agg.settled)
	})

	t.Run("poll", func(t *testing.T) {
		t.Parallel()
		agg := held(t)
		seq := agg.beginRead(ForgeGitHub)
		agg.MarkSettled(ForgeGitHub, "o/a", 1)
		require.Len(t, agg.settled, 1)

		agg.mergePendingResult(t.Context(), ForgeGitHub, seq, PendingResult{Pulls: []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 2}}})
		assert.Empty(t, agg.settled)
	})
}

type gatedPendingSource struct {
	githubSource
	asked, release chan struct{}
}

func (g gatedPendingSource) RefreshPending(context.Context, []PullRequestRef) (PendingResult, error) {
	close(g.asked)
	<-g.release

	return PendingResult{}, nil
}

// A CI poll is an open read from the number it takes until it lands, and a
// poll of one forge doesn't name another.
func TestAggregator_ACIPollIsOpenWhileItsReadRuns(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{githubSource{}})
	src := gatedPendingSource{asked: make(chan struct{}), release: make(chan struct{})}
	done := make(chan struct{})
	go func() {
		defer close(done)
		agg.pollBatched(t.Context(), ForgeGitHub, src, []pendingItem{{ref: PullRequestRef{FullName: "o/a", Number: 2}, ciPending: true}})
	}()
	<-src.asked

	assert.Equal(t, map[Forge]uint64{ForgeGitHub: agg.currentSeq()}, agg.openReads.oldest(agg.forges()))

	close(src.release)
	<-done
	assert.Empty(t, agg.openReads.oldest(agg.forges()))
}
