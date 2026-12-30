package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A list saved before listing times were kept has none, so it is read again.
func TestInit_AddsListingTimesToAnOlderDatabase(t *testing.T) {
	t.Parallel()
	db := openMigratedDB(t)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	ctx := t.Context()
	require.NoError(t, store.Init(ctx))
	require.NoError(t, store.StartReleaseRead(ctx, dashboard.ForgeGitHub, "o/r"))
	require.NoError(t, store.SaveReleaseRead(ctx, dashboard.ForgeGitHub, "o/r", nil, releaseReadAt))
	for _, stmt := range []string{
		"ALTER TABLE release_reads DROP COLUMN listed_at",
		"ALTER TABLE milestone_reads DROP COLUMN listed_at",
	} {
		_, err := db.ExecContext(ctx, stmt)
		require.NoError(t, err)
	}

	require.NoError(t, store.Init(ctx))

	reads, err := store.ReleaseReads(ctx)
	require.NoError(t, err)
	assert.Equal(t, []dashboard.ReleaseRead{{Forge: dashboard.ForgeGitHub, Repo: "o/r", ReadAt: releaseReadAt}}, reads)
	_, err = store.MilestoneReads(ctx)
	require.NoError(t, err)
}
