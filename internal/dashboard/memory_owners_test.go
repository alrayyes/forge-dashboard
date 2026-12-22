package dashboard_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/memstats"
)

func ownerNamed(t *testing.T, owners []memstats.Owner, name string) memstats.Owner {
	t.Helper()

	for _, o := range owners {
		if o.Name == name {
			return o
		}
	}
	require.Failf(t, "owner missing", "no owner called %q in %v", name, owners)

	return memstats.Owner{}
}

func refreshedAggregator(t *testing.T, opts ...dashboard.AggregatorOption) *dashboard.Aggregator {
	t.Helper()

	src := &fakeSource{result: dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 1, Title: "a title"}},
		Issues:       []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 2}},
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/a"}},
	}}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, opts...)
	agg.Refresh(t.Context())

	return agg
}

func TestAggregatorMemoryOwners_SnapshotCountsItsRowsAndSizesItsJSON(t *testing.T) {
	t.Parallel()

	snap := ownerNamed(t, refreshedAggregator(t).MemoryOwners(), "snapshot")

	assert.Equal(t, 3, snap.Entries, "one pull request, one issue, one repo")
	assert.Positive(t, snap.Bytes)
	assert.True(t, snap.Approximate, "the size is the encoded size, not the heap's")
}

func TestAggregatorMemoryOwners_SavedPayloadsAreCountedExactly(t *testing.T) {
	t.Parallel()

	cache := &memSnapshotCache{}
	owners := refreshedAggregator(t, dashboard.WithSnapshotCache(cache)).MemoryOwners()

	saved := ownerNamed(t, owners, "snapshot_saved")

	assert.Equal(t, 1, saved.Entries, "one repo's payload")
	assert.Positive(t, saved.Bytes)
	assert.False(t, saved.Approximate)
}

func TestAggregatorMemoryOwners_SubscribersAreCountedUntilTheyLeave(t *testing.T) {
	t.Parallel()

	agg := refreshedAggregator(t)
	_, leave := agg.Subscribe()

	assert.Equal(t, 1, ownerNamed(t, agg.MemoryOwners(), "snapshot_subscribers").Entries)

	leave()

	assert.Zero(t, ownerNamed(t, agg.MemoryOwners(), "snapshot_subscribers").Entries)
}

func TestServiceMemoryOwners_IsEmptyBeforeAnyAggregatorRuns(t *testing.T) {
	t.Parallel()

	assert.Empty(t, dashboard.NewService(time.Minute).MemoryOwners())
}
