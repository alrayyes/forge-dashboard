package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A close the forge accepted is stored at once, and keeps everything else.
func TestSetMilestoneState_ChangesOnlyTheStateAndItsStamp(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	readMilestones(t, store, storedMilestone(1, "a"), storedMilestone(2, "b"))
	at := milestoneReadAt.Add(time.Minute)

	require.NoError(t, store.SetMilestoneState(t.Context(), dashboard.ForgeGitHub, "o/r", 1, dashboard.MilestoneClosed, at))

	got, err := store.Milestones(t.Context())
	require.NoError(t, err)
	want := storedMilestone(1, "a")
	want.State, want.UpdatedAt = dashboard.MilestoneClosed, at
	assert.Equal(t, []dashboard.RepoMilestone{want, storedMilestone(2, "b")}, got)
	reads, err := store.MilestoneReads(t.Context())
	require.NoError(t, err)
	assert.False(t, reads[0].Stale)
}

// A read that began before the write holds the old state and must not undo it.
func TestSetMilestoneState_AReadAlreadyRunningDoesNotUndoIt(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	readMilestones(t, store, storedMilestone(1, "a"))
	require.NoError(t, store.StartMilestoneRead(t.Context(), dashboard.ForgeGitHub, "o/r"))

	require.NoError(t, store.SetMilestoneState(t.Context(), dashboard.ForgeGitHub, "o/r", 1, dashboard.MilestoneClosed, milestoneReadAt))
	require.NoError(t, store.SaveMilestoneRead(t.Context(), dashboard.ForgeGitHub, "o/r",
		[]dashboard.RepoMilestone{storedMilestone(1, "a")}, milestoneReadAt))

	got, err := store.Milestones(t.Context())
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.MilestoneClosed, got[0].State)
}

// A milestone the list doesn't hold yet leaves the repository to be read.
func TestSetMilestoneState_AnUnknownMilestoneMarksTheRepositoryStale(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	readMilestones(t, store, storedMilestone(1, "a"))

	require.NoError(t, store.SetMilestoneState(t.Context(), dashboard.ForgeGitHub, "o/r", 9, dashboard.MilestoneClosed, milestoneReadAt))

	got, err := store.Milestones(t.Context())
	require.NoError(t, err)
	assert.Len(t, got, 1)
	reads, err := store.MilestoneReads(t.Context())
	require.NoError(t, err)
	assert.True(t, reads[0].Stale)
}

// Forges ignore the casing of a repository name, so a write made under another
// casing changed the milestone the list holds under this one.
func TestMilestoneRepoName_IsTheStoredCasing(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	readMilestones(t, store, storedMilestone(1, "a"))

	for given, want := range map[string]string{"O/R": "o/r", "o/r": "o/r", "Other/Repo": "Other/Repo"} {
		got, err := store.MilestoneRepoName(t.Context(), dashboard.ForgeGitHub, given)

		require.NoError(t, err)
		assert.Equal(t, want, got, given)
	}
}
