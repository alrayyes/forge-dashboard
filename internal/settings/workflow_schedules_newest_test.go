package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A forge drops old runs from its history, and the newest one that started is
// what a hidden missed run is keyed to.
func TestStore_TheNewestRunIDOutlastsTheRun(t *testing.T) {
	t.Parallel()
	ctx, gh := t.Context(), dashboard.ForgeGitHub
	at := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	store := newTestStore(t)
	require.NoError(t, store.SaveWorkflowSchedules(ctx, gh, scheduleRepo, "h", []dashboard.WorkflowSchedule{nightly("0 3 * * *")}, at))

	for _, run := range []*dashboard.ScheduleRun{{ID: 7, StartedAt: at}, {ID: 5, StartedAt: at}, nil} {
		require.NoError(t, store.SaveScheduledLastRun(ctx, gh, scheduleRepo, "nightly.yml", run, at))
		assert.Equal(t, int64(7), onlySchedule(t, store).NewestRunID)
	}
}

func TestInit_ADatabaseWithoutNewestRunIDsTakesTheKeptRun(t *testing.T) {
	t.Parallel()
	db := openMigratedDB(t)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	at := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	require.NoError(t, store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, scheduleRepo, "h", []dashboard.WorkflowSchedule{nightly("0 3 * * *")}, at))
	require.NoError(t, store.SaveScheduledLastRun(t.Context(), dashboard.ForgeGitHub, scheduleRepo, "nightly.yml", &dashboard.ScheduleRun{ID: 5, StartedAt: at}, at))
	_, err = db.ExecContext(t.Context(), "ALTER TABLE workflow_schedules DROP COLUMN seen_run_id")
	require.NoError(t, err)

	require.NoError(t, store.Init(t.Context()))

	assert.Equal(t, int64(5), onlySchedule(t, store).NewestRunID)
}
