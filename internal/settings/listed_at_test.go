package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A GitHub delivery that is lost is never sent again, so a list no delivery
// changed for hours is read again, whatever other deliveries said since.
func TestBackfill_AGitHubReleaseDeletedWithoutADeliveryLeavesTheList(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	source := &countingReleaseSource{}
	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(ctx)
	longAgo := time.Now().Add(-dashboard.ListRereadAfter - time.Minute)
	require.NoError(t, store.StartReleaseRead(ctx, dashboard.ForgeGitHub, "o/r"))
	require.NoError(t, store.SaveReleaseRead(ctx, dashboard.ForgeGitHub, "o/r",
		[]dashboard.PublishedRelease{storedRelease(1, "v1"), storedRelease(2, "deleted")}, longAgo))
	require.NoError(t, store.ApplyReleaseDelivery(ctx, storedRelease(1, "v1"), false, time.Now()))

	agg.BackfillReleases(ctx, store)
	agg.BackfillReleases(ctx, store)

	got, err := store.Releases(ctx)
	require.NoError(t, err)
	assert.Equal(t, []dashboard.PublishedRelease{storedRelease(1, "v1")}, got)
	assert.Equal(t, 1, source.reads)
}

func TestMilestoneBackfill_GitHubIsReadAgainAfterHoursWithNoIssueEvent(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeGitHub)
	agg, store := backfillOf(t, source)
	ctx := t.Context()
	agg.BackfillMilestones(ctx, store)
	longAgo := time.Now().Add(-dashboard.ListRereadAfter - time.Minute)
	require.NoError(t, store.StartMilestoneRead(ctx, dashboard.ForgeGitHub, "o/a"))
	require.NoError(t, store.SaveMilestoneRead(ctx, dashboard.ForgeGitHub, "o/a", []dashboard.RepoMilestone{
		{Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 9, Title: "deleted", State: dashboard.MilestoneOpen},
	}, longAgo))
	// A delivery about another milestone is no read of the list.
	require.NoError(t, store.ApplyMilestoneDelivery(ctx, dashboard.RepoMilestone{
		Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 1, Title: "v1", State: dashboard.MilestoneClosed,
	}, true, time.Now()))

	agg.BackfillMilestones(ctx, store)

	assert.Equal(t, 2, source.readsOf("o/a"))
	assert.Equal(t, 1, source.readsOf("o/b"))
	got, err := store.Milestones(ctx)
	require.NoError(t, err)
	for _, m := range got {
		assert.NotEqual(t, "deleted", m.Title)
	}
}

func TestReleases_ADeliveryDuringAReReadStillWins(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	both := []dashboard.PublishedRelease{storedRelease(1, "v1"), storedRelease(2, "v2")}
	require.NoError(t, store.StartReleaseRead(ctx, dashboard.ForgeGitHub, "o/r"))
	require.NoError(t, store.SaveReleaseRead(ctx, dashboard.ForgeGitHub, "o/r", both, releaseReadAt))
	require.NoError(t, store.StartReleaseRead(ctx, dashboard.ForgeGitHub, "o/r"))
	require.NoError(t, store.ApplyReleaseDelivery(ctx, storedRelease(2, "v2"), true, releaseReadAt))

	require.NoError(t, store.SaveReleaseRead(ctx, dashboard.ForgeGitHub, "o/r", both, releaseReadAt))

	got, err := store.Releases(ctx)
	require.NoError(t, err)
	assert.Equal(t, []dashboard.PublishedRelease{storedRelease(1, "v1")}, got)
}
