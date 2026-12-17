package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// threeRepoForge is a forge with three repos whose full reads can be made to
// fail while webhook (scoped) reads go on working.
func threeRepoForge() *failsFull {
	src := &failsFull{fakeRepoRefresherSource: newFakeRepoRefresherSource()}
	for _, name := range []string{"o/a", "o/b", "o/c"} {
		src.setRepo(name, nil)
	}

	return src
}

func refreshRepo(t *testing.T, agg *dashboard.Aggregator, name string) {
	t.Helper()
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", name, "o/"+name))
}

// A forge whose full read failed shows old data, and says how much (#4977).
func TestAggregator_AFailedFullReadCountsTheReposStillOld(t *testing.T) {
	t.Parallel()

	src := threeRepoForge()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	good := health(agg.Get(), dashboard.ForgeGitHub)
	assert.Zero(t, good.StaleRepoCount, "current data has no count")
	assert.Nil(t, good.FreshestReadAt)

	src.down.Store(true)
	agg.Refresh(t.Context())

	h := health(agg.Get(), dashboard.ForgeGitHub)
	require.NotNil(t, h.StaleSince)
	assert.Equal(t, 3, h.StaleRepoCount)
	require.NotNil(t, h.FreshestReadAt)
	assert.Equal(t, *h.StaleSince, *h.FreshestReadAt, "nothing has read fine since the last good read")
}

// Webhook reads make some repos current while the full read keeps failing:
// the count falls, and the freshest read moves to the newest of them.
func TestAggregator_ScopedReadsLowerTheCountAndMoveTheFreshestRead(t *testing.T) {
	t.Parallel()

	src := threeRepoForge()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	src.down.Store(true)
	agg.Refresh(t.Context())
	since := *health(agg.Get(), dashboard.ForgeGitHub).StaleSince

	refreshRepo(t, agg, "a")
	h := health(agg.Get(), dashboard.ForgeGitHub)
	require.False(t, h.Reachable, "two repos are still old")
	require.NotNil(t, h.StaleSince)
	assert.Equal(t, since, *h.StaleSince, "staleSince is still the oldest data on show")
	assert.Equal(t, 2, h.StaleRepoCount)
	require.NotNil(t, h.FreshestReadAt)
	first := *h.FreshestReadAt
	assert.True(t, first.After(since))

	refreshRepo(t, agg, "b")
	h = health(agg.Get(), dashboard.ForgeGitHub)
	assert.Equal(t, 1, h.StaleRepoCount)
	require.NotNil(t, h.FreshestReadAt)
	assert.True(t, h.FreshestReadAt.After(first), "b was read after a")

	refreshRepo(t, agg, "c")
	h = health(agg.Get(), dashboard.ForgeGitHub)
	assert.True(t, h.Reachable, "every repo is current")
	assert.Nil(t, h.StaleSince)
	assert.Zero(t, h.StaleRepoCount, "no staleSince, no freshness")
	assert.Nil(t, h.FreshestReadAt)
}

// A later full failure starts the facts again from what is old then.
func TestAggregator_ANewFailureAfterAGoodReadForgetsEarlierScopedReads(t *testing.T) {
	t.Parallel()

	src := threeRepoForge()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	src.down.Store(true)
	agg.Refresh(t.Context())
	refreshRepo(t, agg, "a")
	src.down.Store(false)
	agg.Refresh(t.Context())
	src.down.Store(true)
	agg.Refresh(t.Context())

	h := health(agg.Get(), dashboard.ForgeGitHub)
	assert.Equal(t, 3, h.StaleRepoCount)
	require.NotNil(t, h.FreshestReadAt)
	assert.Equal(t, *h.StaleSince, *h.FreshestReadAt)
}

// A held pass keeps the forge reachable with its rows, and has no staleSince,
// so it has no freshness facts either.
func TestAggregator_AHeldPassHasNoFreshnessFacts(t *testing.T) {
	t.Parallel()

	agg, src, timers := slowForge(t)
	missOnce(t, agg, src, timers)

	h := health(agg.Get(), dashboard.ForgeGitHub)
	require.True(t, h.Reachable)
	assert.Zero(t, h.StaleRepoCount)
	assert.Nil(t, h.FreshestReadAt)
}

// The saved rows of an earlier run are all old, each from when it was read, and
// the freshest read is the newest of them.
func TestAggregator_AfterARestart_TheSavedReposAreAllOld(t *testing.T) {
	t.Parallel()

	cache := &memSnapshotCache{}
	first := threeRepoForge()
	dashboard.NewAggregator([]dashboard.Source{first}, dashboard.WithSnapshotCache(cache)).Refresh(t.Context())

	restarted := dashboard.NewAggregator([]dashboard.Source{threeRepoForge()}, dashboard.WithSnapshotCache(cache))

	h := health(restarted.Get(), dashboard.ForgeGitHub)
	require.True(t, h.Starting)
	assert.Equal(t, 3, h.StaleRepoCount)
	require.NotNil(t, h.FreshestReadAt)
	assert.Equal(t, *h.StaleSince, *h.FreshestReadAt)

	refreshRepo(t, restarted, "a")
	h = health(restarted.Get(), dashboard.ForgeGitHub)
	assert.Equal(t, 2, h.StaleRepoCount)
	require.NotNil(t, h.FreshestReadAt)
	assert.True(t, h.FreshestReadAt.After(*h.StaleSince))
}

// A forge that last answered with no repos has nothing old to count, so a
// failed read carries neither fact: the pair is both or neither.
func TestAggregator_AForgeThatLastAnsweredWithNoReposHasNoFreshnessFacts(t *testing.T) {
	t.Parallel()

	src := &failsFull{fakeRepoRefresherSource: newFakeRepoRefresherSource()}
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	src.down.Store(true)
	agg.Refresh(t.Context())

	h := health(agg.Get(), dashboard.ForgeGitHub)
	require.NotNil(t, h.StaleSince, "the earlier answer is still on show")
	assert.Zero(t, h.StaleRepoCount)
	assert.Nil(t, h.FreshestReadAt, "no count, so no freshest read")
}

// A scoped read that lands after the last good full read, followed by a full
// failure, still moves freshestReadAt past staleSince while every repo is old.
// The fact is true; it says nothing is current unless staleRepoCount is below
// the repo count (docs/design/live-updates.md).
func TestAggregator_AScopedReadBeforeAFullFailureDoesNotLowerTheCount(t *testing.T) {
	t.Parallel()

	src := threeRepoForge()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	refreshRepo(t, agg, "a")
	src.down.Store(true)
	agg.Refresh(t.Context())

	h := health(agg.Get(), dashboard.ForgeGitHub)
	require.NotNil(t, h.StaleSince)
	assert.Equal(t, 3, h.StaleRepoCount, "every repo is old, so no repo is current")
	require.NotNil(t, h.FreshestReadAt)
	assert.False(t, h.FreshestReadAt.Before(*h.StaleSince))
}
