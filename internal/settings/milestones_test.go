package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var milestoneReadAt = time.Date(2026, 6, 1, 8, 0, 0, 0, time.UTC)

func storedMilestone(number int, title string) dashboard.RepoMilestone {
	return dashboard.RepoMilestone{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: number, Title: title, Description: "about " + title,
		State: dashboard.MilestoneOpen, DueOn: "2026-07-01", OpenCount: 2, ClosedCount: 3,
		URL: "https://x.test/m/" + title, UpdatedAt: milestoneReadAt.Add(-time.Hour),
	}
}

func readMilestones(t *testing.T, store *settings.Store, milestones ...dashboard.RepoMilestone) {
	t.Helper()
	ctx := t.Context()
	require.NoError(t, store.StartMilestoneRead(ctx, dashboard.ForgeGitHub, "o/r"))
	require.NoError(t, store.SaveMilestoneRead(ctx, dashboard.ForgeGitHub, "o/r", milestones, milestoneReadAt))
}

// A milestone with nothing open is stored with its closed count, and a read
// replaces what an earlier one stored.
func TestMilestones_AReadReplacesWhatWasStored(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	done := storedMilestone(1, "done")
	done.State, done.OpenCount, done.ClosedCount, done.DueOn = dashboard.MilestoneClosed, 0, 7, ""
	readMilestones(t, store, done, storedMilestone(2, "gone"))

	readMilestones(t, store, done, storedMilestone(3, "new"))

	got, err := store.Milestones(t.Context())
	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, done, got[0])
	assert.Equal(t, 3, got[1].Number)
	reads, err := store.MilestoneReads(t.Context())
	require.NoError(t, err)
	require.Len(t, reads, 1)
	assert.Equal(t, milestoneReadAt, reads[0].ReadAt)
	assert.False(t, reads[0].Stale)
}

// A delivery for a repository never read is not kept: its first read brings
// the milestone.
func TestMilestones_ADeliveryBeforeTheFirstReadIsNotKept(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)

	require.NoError(t, store.ApplyMilestoneDelivery(t.Context(), storedMilestone(1, "a"), false, milestoneReadAt))

	got, err := store.Milestones(t.Context())
	require.NoError(t, err)
	assert.Empty(t, got)
}

// An edit changes what the milestone says and keeps the issue-only counts,
// which a delivery's own counts may not be. A new milestone starts at none and
// is marked to be read again for its real counts.
func TestMilestones_ADeliveryKeepsTheCounts(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	readMilestones(t, store, storedMilestone(1, "one"))
	edited := storedMilestone(1, "renamed")
	edited.OpenCount, edited.ClosedCount = 99, 99
	created := storedMilestone(2, "two")
	created.OpenCount, created.ClosedCount = 99, 99

	require.NoError(t, store.ApplyMilestoneDelivery(ctx, edited, false, milestoneReadAt.Add(time.Minute)))
	reads, err := store.MilestoneReads(ctx)
	require.NoError(t, err)
	assert.False(t, reads[0].Stale, "an edit knows its counts")
	require.NoError(t, store.ApplyMilestoneDelivery(ctx, created, false, milestoneReadAt.Add(2*time.Minute)))

	got, err := store.Milestones(ctx)
	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, "renamed", got[0].Title)
	assert.Equal(t, 2, got[0].OpenCount)
	assert.Equal(t, 3, got[0].ClosedCount)
	assert.Equal(t, 0, got[1].OpenCount)
	reads, err = store.MilestoneReads(ctx)
	require.NoError(t, err)
	assert.True(t, reads[0].Stale, "a new milestone's counts are not known")
	assert.Equal(t, milestoneReadAt.Add(2*time.Minute), reads[0].ReadAt)
}

// A deleted milestone leaves the list, and an older read that is still going
// can't bring it back.
func TestMilestones_ADeletionSticksThroughALaterSave(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	require.NoError(t, store.StartMilestoneRead(ctx, dashboard.ForgeGitHub, "o/r"))
	require.NoError(t, store.ApplyMilestoneDelivery(ctx, storedMilestone(1, "a"), false, milestoneReadAt))
	require.NoError(t, store.SaveMilestoneRead(ctx, dashboard.ForgeGitHub, "o/r", []dashboard.RepoMilestone{storedMilestone(1, "a")}, milestoneReadAt))
	require.NoError(t, store.StartMilestoneRead(ctx, dashboard.ForgeGitHub, "o/r"))

	require.NoError(t, store.ApplyMilestoneDelivery(ctx, storedMilestone(1, "a"), true, milestoneReadAt))
	require.NoError(t, store.SaveMilestoneRead(ctx, dashboard.ForgeGitHub, "o/r", []dashboard.RepoMilestone{storedMilestone(1, "a")}, milestoneReadAt))

	got, err := store.Milestones(ctx)
	require.NoError(t, err)
	assert.Empty(t, got)
}

// Marking a repository stale asks for another read, and a read that begins
// after the mark clears it.
func TestMilestones_StaleUntilTheNextRead(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	readMilestones(t, store, storedMilestone(1, "a"))

	require.NoError(t, store.MarkMilestonesStale(ctx, dashboard.ForgeGitHub, "o/r"))
	reads, err := store.MilestoneReads(ctx)
	require.NoError(t, err)
	assert.True(t, reads[0].Stale)

	require.NoError(t, store.StartMilestoneRead(ctx, dashboard.ForgeGitHub, "o/r"))
	require.NoError(t, store.SaveMilestoneRead(ctx, dashboard.ForgeGitHub, "o/r", nil, milestoneReadAt))
	reads, err = store.MilestoneReads(ctx)
	require.NoError(t, err)
	assert.False(t, reads[0].Stale)
}

// A repository never read has nothing to mark.
func TestMilestones_MarkingAnUnreadRepositoryDoesNothing(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)

	require.NoError(t, store.MarkMilestonesStale(t.Context(), dashboard.ForgeGitHub, "o/r"))

	reads, err := store.MilestoneReads(t.Context())
	require.NoError(t, err)
	assert.Empty(t, reads)
}

// What was read on one Forgejo instance is not what another one holds.
func TestMilestones_AnotherForgejoInstanceForgetsThem(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	require.NoError(t, store.Set(ctx, settings.Credentials{ForgejoURL: "https://one.example"}))
	require.NoError(t, store.StartMilestoneRead(ctx, dashboard.ForgeForgejo, "o/r"))
	m := storedMilestone(1, "a")
	m.Forge = dashboard.ForgeForgejo
	require.NoError(t, store.SaveMilestoneRead(ctx, dashboard.ForgeForgejo, "o/r", []dashboard.RepoMilestone{m}, milestoneReadAt))

	require.NoError(t, store.Set(ctx, settings.Credentials{ForgejoURL: "https://two.example"}))

	got, err := store.Milestones(ctx)
	require.NoError(t, err)
	assert.Empty(t, got)
	reads, err := store.MilestoneReads(ctx)
	require.NoError(t, err)
	assert.Empty(t, reads)
}
