package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAggregator_RecordUpToDate(t *testing.T) {
	t.Parallel()

	t.Run("a refused update that says up to date drops behind", func(t *testing.T) {
		t.Parallel()
		pr := botPR("a", true, dashboard.CISuccess)
		pr.MergeStatus = dashboard.MergeUnknown
		agg, _ := botAggregator(t, newBotSource(pr))

		agg.RecordUpToDate(dashboard.ForgeGitHub, "o/r", 7)

		prs := agg.Get().PullRequests
		require.Len(t, prs, 1)
		assert.False(t, prs[0].Behind)
	})

	t.Run("a pull request the snapshot does not hold is ignored", func(t *testing.T) {
		t.Parallel()
		agg, _ := botAggregator(t, newBotSource(botPR("a", true, dashboard.CISuccess)))

		agg.RecordUpToDate(dashboard.ForgeGitHub, "o/r", 99)

		assert.True(t, agg.Get().PullRequests[0].Behind)
	})
}

func TestAggregator_RecordUpToDate_OverrideLifetime(t *testing.T) {
	t.Parallel()

	// held starts a read of a behind pull request and parks it inside Fetch.
	// The returned release lets it finish and waits for it to be applied.
	held := func(t *testing.T) (*dashboard.Aggregator, *botSource, func()) {
		t.Helper()
		src := newBotSource(botPR("a", true, dashboard.CISuccess))
		agg, _ := botAggregator(t, src)
		src.mu.Lock()
		src.gate, src.started = make(chan struct{}), make(chan struct{})
		gate, started := src.gate, src.started
		src.mu.Unlock()

		done := make(chan struct{})
		go func() { agg.Refresh(t.Context()); close(done) }()
		<-started

		return agg, src, func() {
			close(gate)
			<-done
		}
	}

	t.Run("a read already in flight can't bring Behind back, a later one does", func(t *testing.T) {
		t.Parallel()
		agg, src, release := held(t)

		agg.RecordUpToDate(dashboard.ForgeGitHub, "o/r", 7)
		release()

		require.Len(t, agg.Get().PullRequests, 1)
		assert.False(t, agg.Get().PullRequests[0].Behind, "the earlier read must stay cleared")

		src.mu.Lock()
		src.gate, src.started = nil, nil
		src.mu.Unlock()
		agg.Refresh(t.Context())

		assert.True(t, agg.Get().PullRequests[0].Behind, "a later read restores the forge's word")
	})

	t.Run("subscribers are told the moment Behind clears", func(t *testing.T) {
		t.Parallel()
		agg, _, release := held(t)
		defer release()
		ch, unsubscribe := agg.Subscribe()
		defer unsubscribe()

		agg.RecordUpToDate(dashboard.ForgeGitHub, "o/r", 7)

		select {
		case snap := <-ch:
			require.Len(t, snap.PullRequests, 1)
			assert.False(t, snap.PullRequests[0].Behind)
		case <-time.After(5 * time.Second):
			t.Fatal("no snapshot arrived when Behind cleared")
		}
	})
}
