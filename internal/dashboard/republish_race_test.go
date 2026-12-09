package dashboard_test

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// numberedSource reports a different pull request number on every fetch, so a
// snapshot says which refresh produced it.
type numberedSource struct{ n atomic.Int64 }

func (c *numberedSource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: int(c.n.Add(1))}},
	}
}

func (c *numberedSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func TestAggregator_RepublishRacingRefresh_StreamEndsOnNewestBoard(t *testing.T) {
	t.Parallel()

	agg := dashboard.NewAggregator([]dashboard.Source{&numberedSource{}})
	agg.Refresh(t.Context())

	ch, unsubscribe := agg.Subscribe()
	defer unsubscribe()

	stale := 0

	for range 300 {
		var wg sync.WaitGroup

		done := make(chan struct{})

		wg.Add(9)

		go func() { defer wg.Done(); defer close(done); agg.Refresh(t.Context()) }()
		for range 8 {
			go func() {
				defer wg.Done()

				for {
					select {
					case <-done:
						return
					default:
						agg.Republish()
					}
				}
			}()
		}
		wg.Wait()

		var last dashboard.Snapshot

		for drained := false; !drained; {
			select {
			case s := <-ch:
				last = s
			default:
				drained = true
			}
		}

		require.NotEmpty(t, last.PullRequests)

		if last.PullRequests[0].Number != agg.Get().PullRequests[0].Number {
			stale++
		}
	}

	assert.Zero(t, stale, "rounds where the stream's last board was older than the current one")
}
