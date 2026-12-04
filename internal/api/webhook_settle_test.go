package api_test

import (
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Settling tells every subscriber a new snapshot, so a delivery that names no
// repository must settle nothing.
func TestSettleFromDelivery_NeedsARepository(t *testing.T) {
	t.Parallel()

	source := &repoCountingSource{fetchCalls: &atomic.Int64{}}
	_, _, service := newTestServerWithService(t, source, (&heldTimers{}).After)
	require.Eventually(t, func() bool { return source.fetchCalls.Load() >= 1 }, time.Second, 5*time.Millisecond)
	snapshots, unsubscribe, ok := service.Subscribe()
	require.True(t, ok)
	defer unsubscribe()
	// Let the first refresh finish publishing.
	for quiet := false; !quiet; {
		select {
		case <-snapshots:
		case <-time.After(100 * time.Millisecond):
			quiet = true
		}
	}
	closed := dashboard.Delivery{
		PullRequest: 7, Closed: true,
		Change: &dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: dashboard.FactPullRequestMerged, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 7}}},
	}

	api.SettleFromDelivery(service, closed)
	assert.Empty(t, snapshots, "no repository, nothing to settle")

	closed.FullName = "alrayyes/a"
	api.SettleFromDelivery(service, closed)
	assert.Len(t, snapshots, 1)
}
