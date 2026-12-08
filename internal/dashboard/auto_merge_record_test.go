package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func autoMergePR(on bool) dashboard.PullRequest {
	pr := botPR("a", false, dashboard.CIPending)
	pr.AutoMergeEnabled = &on
	if on {
		pr.AutoMergeHeldBy = dashboard.AutoMergeHeldByForge
	}

	return pr
}

func recordAutoMerge(agg *dashboard.Aggregator, on bool) {
	agg.RecordAutoMerge(dashboard.ForgeGitHub, "o/r", 7, on)
}

func assertAutoMerge(t *testing.T, snap dashboard.Snapshot, on bool) {
	t.Helper()

	require.Len(t, snap.PullRequests, 1)
	pr := snap.PullRequests[0]
	require.NotNil(t, pr.AutoMergeEnabled)
	assert.Equal(t, on, *pr.AutoMergeEnabled)
	holder := dashboard.AutoMergeHolder("")
	if on {
		holder = dashboard.AutoMergeHeldByForge
	}
	assert.Equal(t, holder, pr.AutoMergeHeldBy)
}

func TestAggregator_RecordAutoMerge(t *testing.T) {
	t.Parallel()

	for name, on := range map[string]bool{"turned on": true, "turned off": false} {
		t.Run(name+": the snapshot and subscribers say so at once", func(t *testing.T) {
			t.Parallel()
			agg, _ := botAggregator(t, newBotSource(autoMergePR(!on)))
			ch, unsubscribe := agg.Subscribe()
			defer unsubscribe()

			recordAutoMerge(agg, on)

			assertAutoMerge(t, agg.Get(), on)
			select {
			case snap := <-ch:
				assertAutoMerge(t, snap, on)
			case <-time.After(time.Second):
				t.Fatal("subscriber was not told")
			}
		})

		for read, refresh := range map[string]func(*testing.T, *dashboard.Aggregator){
			"full": func(t *testing.T, agg *dashboard.Aggregator) {
				t.Helper()
				agg.Refresh(t.Context())
			},
			"scoped": func(t *testing.T, agg *dashboard.Aggregator) {
				t.Helper()
				agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "r", "o/r")
			},
		} {
			t.Run(name+": a "+read+" read that started earlier can't put the old state back", func(t *testing.T) {
				t.Parallel()
				src := newBotSource(autoMergePR(!on))
				agg, _ := botAggregator(t, src)
				gate, started := make(chan struct{}), make(chan struct{})
				src.mu.Lock()
				src.gate, src.started = gate, started
				src.mu.Unlock()
				done := make(chan struct{})
				go func() { refresh(t, agg); close(done) }()
				<-started

				recordAutoMerge(agg, on)
				close(gate)
				<-done

				assertAutoMerge(t, agg.Get(), on)
			})
		}

		t.Run(name+": a later read wins", func(t *testing.T) {
			t.Parallel()
			src := newBotSource(autoMergePR(!on))
			agg, _ := botAggregator(t, src)
			recordAutoMerge(agg, on)

			// Someone changed it back on the forge.
			agg.Refresh(t.Context())

			assertAutoMerge(t, agg.Get(), !on)
		})
	}
}
