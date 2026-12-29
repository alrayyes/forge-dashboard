package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.ScheduleStore = (*settings.Store)(nil)

func nightly(crons ...string) dashboard.WorkflowSchedule {
	wf := dashboard.WorkflowSchedule{File: "nightly.yml", Name: "Nightly", URL: "https://forge.example/w", State: dashboard.WorkflowActive, Dispatchable: true}
	for _, c := range crons {
		wf.Schedules = append(wf.Schedules, dashboard.CronLine{Cron: c, Timezone: "Europe/Amsterdam"})
	}

	return wf
}

const scheduleRepo = "demo-lab/portal"

func onlySchedule(t *testing.T, store *settings.Store) dashboard.StoredSchedule {
	t.Helper()
	got, err := store.WorkflowSchedules(t.Context())
	require.NoError(t, err)
	require.Len(t, got, 1)

	return got[0]
}

func TestStore_WorkflowSchedules(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	first := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	later := first.Add(time.Hour)
	run := &dashboard.ScheduleRun{ID: 5, Status: dashboard.ScheduleRunRunning, URL: "https://forge.example/r", Commit: "abc", CreatedAt: first.Add(-time.Minute), StartedAt: first}
	gh := dashboard.ForgeGitHub
	save := func(store *settings.Store, at time.Time, workflows ...dashboard.WorkflowSchedule) {
		require.NoError(t, store.SaveWorkflowSchedules(ctx, gh, scheduleRepo, "h1", workflows, at))
	}

	t.Run("a new workflow has no run read yet", func(t *testing.T) {
		t.Parallel()
		store := newTestStore(t)
		save(store, first, nightly("0 3 * * *"))

		got := onlySchedule(t, store)
		assert.Equal(t, dashboard.StoredSchedule{Forge: gh, Repo: scheduleRepo, WorkflowSchedule: nightly("0 3 * * *"), Since: first, TurnedOnAt: first, RunReason: dashboard.ScheduleNotReadYet}, got)
		reads, err := store.ScheduleReads(ctx)
		require.NoError(t, err)
		assert.Equal(t, []dashboard.ScheduleRead{{Forge: gh, Repo: scheduleRepo, ReadAt: first, Head: "h1"}}, reads)
	})

	t.Run("a run is kept through another read of the workflow", func(t *testing.T) {
		t.Parallel()
		store := newTestStore(t)
		save(store, first, nightly("0 3 * * *"))
		require.NoError(t, store.SaveScheduledLastRun(ctx, gh, scheduleRepo, "nightly.yml", run, first))
		save(store, later, nightly("0 3 * * *"))

		got := onlySchedule(t, store)
		assert.Equal(t, run, got.LastRun)
		assert.Equal(t, first, got.RunReadAt)
		assert.Empty(t, got.RunReason)
		assert.Equal(t, first, got.Since)
	})

	t.Run("a failed read keeps the run and its age", func(t *testing.T) {
		t.Parallel()
		store := newTestStore(t)
		save(store, first, nightly("0 3 * * *"))
		require.NoError(t, store.SaveScheduledLastRun(ctx, gh, scheduleRepo, "nightly.yml", run, first))
		require.NoError(t, store.FailScheduledLastRun(ctx, gh, scheduleRepo, "nightly.yml", dashboard.ScheduleReadFailed))

		got := onlySchedule(t, store)
		assert.Equal(t, run, got.LastRun)
		assert.Equal(t, first, got.RunReadAt)
		assert.Equal(t, dashboard.ScheduleReadFailed, got.RunReason)
	})

	t.Run("a repository that can't be read keeps its rows", func(t *testing.T) {
		t.Parallel()
		store := newTestStore(t)
		save(store, first, nightly("0 3 * * *"))
		require.NoError(t, store.FailWorkflowSchedules(ctx, gh, scheduleRepo, dashboard.ScheduleBudgetSpent))

		assert.Equal(t, dashboard.ScheduleBudgetSpent, onlySchedule(t, store).RunReason)
		reads, err := store.ScheduleReads(ctx)
		require.NoError(t, err)
		assert.Equal(t, []dashboard.ScheduleRead{{Forge: gh, Repo: scheduleRepo, ReadAt: first, Head: "h1", Reason: dashboard.ScheduleBudgetSpent}}, reads)
	})

	t.Run("one never read is kept with why", func(t *testing.T) {
		t.Parallel()
		store := newTestStore(t)
		require.NoError(t, store.FailWorkflowSchedules(ctx, gh, scheduleRepo, dashboard.ScheduleReadFailed))

		reads, err := store.ScheduleReads(ctx)
		require.NoError(t, err)
		assert.Equal(t, []dashboard.ScheduleRead{{Forge: gh, Repo: scheduleRepo, Reason: dashboard.ScheduleReadFailed}}, reads)
	})

	t.Run("no run is an answer", func(t *testing.T) {
		t.Parallel()
		store := newTestStore(t)
		save(store, first, nightly("0 3 * * *"))
		require.NoError(t, store.SaveScheduledLastRun(ctx, gh, scheduleRepo, "nightly.yml", nil, later))

		got := onlySchedule(t, store)
		assert.Nil(t, got.LastRun)
		assert.Equal(t, later, got.RunReadAt)
		assert.Empty(t, got.RunReason)
	})

	t.Run("changed lines and a workflow turned back on start over", func(t *testing.T) {
		t.Parallel()
		store := newTestStore(t)
		save(store, first, nightly("0 3 * * *"))
		save(store, later, nightly("0 4 * * *"))
		assert.Equal(t, later, onlySchedule(t, store).Since)

		off := nightly("0 4 * * *")
		off.State = dashboard.WorkflowDisabledManually
		save(store, later.Add(time.Hour), off)
		assert.Equal(t, later, onlySchedule(t, store).Since)
		save(store, later.Add(2*time.Hour), nightly("0 4 * * *"))
		assert.Equal(t, later.Add(2*time.Hour), onlySchedule(t, store).Since)
	})

	t.Run("a deleted workflow drops out", func(t *testing.T) {
		t.Parallel()
		store := newTestStore(t)
		save(store, first, nightly("0 3 * * *"))
		save(store, later)

		got, err := store.WorkflowSchedules(ctx)
		require.NoError(t, err)
		assert.Empty(t, got)
	})

	t.Run("disconnecting the forge forgets it", func(t *testing.T) {
		t.Parallel()
		store := newTestStore(t)
		require.NoError(t, store.SaveWorkflowSchedules(ctx, dashboard.ForgeForgejo, scheduleRepo, "", []dashboard.WorkflowSchedule{nightly("0 3 * * *")}, first))
		require.NoError(t, store.DisconnectForge(ctx, "forgejo"))

		got, err := store.WorkflowSchedules(ctx)
		require.NoError(t, err)
		assert.Empty(t, got)
		reads, err := store.ScheduleReads(ctx)
		require.NoError(t, err)
		assert.Empty(t, reads)
	})
}

func TestInit_ADatabaseWithoutRunCreationTimesKeepsItsRuns(t *testing.T) {
	t.Parallel()
	db := openMigratedDB(t)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	at := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	require.NoError(t, store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, scheduleRepo, "h", []dashboard.WorkflowSchedule{nightly("0 3 * * *")}, at))
	require.NoError(t, store.SaveScheduledLastRun(t.Context(), dashboard.ForgeGitHub, scheduleRepo, "nightly.yml", &dashboard.ScheduleRun{ID: 5, StartedAt: at}, at))
	_, err = db.ExecContext(t.Context(), "ALTER TABLE workflow_schedules DROP COLUMN run_created_at")
	require.NoError(t, err)

	require.NoError(t, store.Init(t.Context()))

	got := onlySchedule(t, store)
	require.NotNil(t, got.LastRun)
	assert.Equal(t, at, got.LastRun.StartedAt)
	assert.True(t, got.LastRun.CreatedAt.IsZero())
}
