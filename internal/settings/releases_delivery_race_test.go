package settings_test

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/alrayyes/forge-dashboard/internal/sqlinterleave"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A read saved in the middle of a delivery must not undo what the delivery
// said.
func TestReleases_AReadSavedMidDeliveryKeepsTheDelivery(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		release dashboard.PublishedRelease
		removed bool
		want    []string
	}{
		"a new release stays":       {release: storedRelease(2, "v2"), want: []string{"v1", "v2"}},
		"a removed release is gone": {release: storedRelease(1, "v1"), removed: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			db, gate, err := sqlinterleave.Open(dbdsn.For(filepath.Join(t.TempDir(), "settings.db")))
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			store := settings.NewStore(db, nil)
			require.NoError(t, store.Init(t.Context()))
			readReleasesInto(t, store, storedRelease(1, "v1"))
			require.NoError(t, store.StartReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r"))

			saved := make(chan error, 1)
			gate.Arm(func(_, query string) bool { return strings.Contains(query, "INTO release_delivered") }, func() {
				go func() {
					saved <- store.SaveReleaseRead(context.Background(), dashboard.ForgeGitHub, "o/r",
						[]dashboard.PublishedRelease{storedRelease(1, "v1")}, releaseReadAt)
				}()
				// Long enough for the save to run now, unless the delivery
				// holds the write lock: then it runs after the delivery.
				select {
				case err := <-saved:
					saved <- err
				case <-time.After(time.Second):
				}
			})

			require.NoError(t, store.ApplyReleaseDelivery(t.Context(), tc.release, tc.removed, releaseReadAt))

			require.False(t, gate.Pending(), "the read was never saved")
			require.NoError(t, <-saved)
			assert.ElementsMatch(t, tc.want, storedTags(t, store))
		})
	}
}

func deliveredRows(t *testing.T, db *sql.DB) int {
	t.Helper()

	var n int
	require.NoError(t, db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM release_delivered`).Scan(&n))

	return n
}

func deliverForgejoRelease(t *testing.T, store *settings.Store) {
	t.Helper()

	require.NoError(t, store.StartReleaseRead(t.Context(), dashboard.ForgeForgejo, "o/r"))
	release := storedRelease(1, "v1")
	release.Forge = dashboard.ForgeForgejo
	require.NoError(t, store.ApplyReleaseDelivery(t.Context(), release, false, releaseReadAt))
}

func TestReleases_DisconnectDropsWhatDeliveriesMarked(t *testing.T) {
	t.Parallel()
	store, db := bothForgesSaved(t)
	deliverForgejoRelease(t, store)
	require.Equal(t, 1, deliveredRows(t, db))

	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))

	assert.Zero(t, deliveredRows(t, db))
}

func TestReleases_AnInstanceMoveDropsWhatDeliveriesMarked(t *testing.T) {
	t.Parallel()
	store, db := bothForgesSaved(t)
	deliverForgejoRelease(t, store)
	require.Equal(t, 1, deliveredRows(t, db))

	require.NoError(t, store.SaveForgejoLink(t.Context(), settings.ForgejoLink{
		Instance: instanceB, Account: "alice", ClientID: "client-2", Token: sampleToken(),
	}))

	assert.Zero(t, deliveredRows(t, db))
}
