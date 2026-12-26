package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A failure recorded before streaks were dated starts its streak at the run
// that is kept.
func TestStore_ScheduledRuns_DateAFailureKeptFromBeforeStreaks(t *testing.T) {
	t.Parallel()

	db := openMigratedDB(t)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	at := time.Date(2026, 12, 20, 2, 0, 0, 0, time.UTC)
	require.NoError(t, store.RecordScheduledRun(t.Context(), scheduledRun(1, true, at)))
	_, err = db.ExecContext(t.Context(), "ALTER TABLE scheduled_runs DROP COLUMN failing_since")
	require.NoError(t, err)

	require.NoError(t, store.Init(t.Context()))

	got, err := store.FailedScheduledRuns(t.Context())
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, at, got[0].FailingSince)
}
