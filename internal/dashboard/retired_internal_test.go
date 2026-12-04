package dashboard

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// scopedSource reads one repo's pull request, as a real forge does for a webhook.
type scopedSource struct{ number int }

func (s *scopedSource) Forge() Forge { return ForgeGitHub }

func (s *scopedSource) Fetch(context.Context) Result {
	return Result{
		Health: ForgeHealth{Forge: ForgeGitHub, Reachable: true},
		Repos:  []Repo{{Forge: ForgeGitHub, FullName: "o/r"}},
	}
}

func (s *scopedSource) FetchRepo(context.Context, string, string, string) ([]PullRequest, []Issue, error) {
	return []PullRequest{{Forge: ForgeGitHub, Repo: "o/r", Number: s.number}}, nil, nil
}

// A scoped read that lands after the sources were replaced was made with the
// old GitHub App: nobody is told about it.
func TestAggregator_ARetiredAggregatorTellsNobodyAboutAScopedRead(t *testing.T) {
	t.Parallel()

	agg := NewAggregator([]Source{&scopedSource{number: 7}})
	agg.Refresh(t.Context())
	snapshots, unsubscribe := agg.Subscribe()
	t.Cleanup(unsubscribe)

	agg.retire()
	require.True(t, agg.RefreshRepo(t.Context(), ForgeGitHub, "o", "r", "o/r"))

	select {
	case snap := <-snapshots:
		t.Fatalf("a retired aggregator published %d pull requests", len(snap.PullRequests))
	default:
	}
}

// A pass that was waiting behind another is not started once the aggregator
// is retired: its snapshot came from the old App.
func TestAggregator_ARetiredAggregatorQueuesNoWritePass(t *testing.T) {
	t.Parallel()

	agg := NewAggregator(nil)
	agg.writeMu.Lock()
	agg.writing = true
	agg.writeMu.Unlock()
	agg.retire()

	agg.runWrites(t.Context(), Snapshot{})

	agg.writeMu.Lock()
	defer agg.writeMu.Unlock()
	assert.Nil(t, agg.queuedWrites)
}

func TestAggregator_ARetiredAggregatorDropsTheWritePassQueuedBehindARunningOne(t *testing.T) {
	t.Parallel()

	var started atomic.Int32
	agg := NewAggregator(nil, WithWriteBudget(defaultWriteBudget, func(_ time.Duration, _ func()) func() bool {
		started.Add(1)

		return func() bool { return true }
	}))
	agg.writeMu.Lock()
	agg.writing = true
	agg.queuedWrites = &queuedWrite{snap: Snapshot{}, ctx: t.Context(), n: 1}
	agg.writeMu.Unlock()
	agg.retire()

	agg.finishWrites()

	assert.Zero(t, started.Load(), "no pass starts")
	agg.writeMu.Lock()
	defer agg.writeMu.Unlock()
	assert.False(t, agg.writing, "the slot is free")
	assert.Nil(t, agg.queuedWrites)
}
