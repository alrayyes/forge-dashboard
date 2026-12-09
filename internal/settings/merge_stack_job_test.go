package settings_test

import (
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var jobTime = time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)

func newJob(t *testing.T, members ...int) dashboard.MergeStackJob {
	t.Helper()
	job, err := dashboard.NewMergeStackJob(dashboard.ForgeGitHub, "o/r", "main", members, jobTime)
	require.NoError(t, err)

	return job
}

func TestStore_MergeStackJob_RoundTripsEveryField(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	created, err := store.CreateMergeStackJob(t.Context(), newJob(t, 1, 2, 3))
	require.NoError(t, err)
	retry, finished := jobTime.Add(time.Minute), jobTime.Add(time.Hour)
	created.Status, created.Phase, created.Step = dashboard.MergeStackRunning, dashboard.MergeStackRetargeting, 1
	created.Code, created.Message, created.RetryAt, created.FinishedAt = dashboard.ActionRateLimited, "Rate limited", &retry, &finished
	found, err := store.SaveMergeStackJob(t.Context(), created)
	require.NoError(t, err)
	require.True(t, found)

	got, ok, err := store.MergeStackJob(t.Context(), created.ID)

	require.NoError(t, err)
	require.True(t, ok)
	assert.True(t, created.Equal(got), "saved %+v, read %+v", created, got)
}

func TestStore_CreateMergeStackJob_GivesItAnID(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)

	job, err := store.CreateMergeStackJob(t.Context(), newJob(t, 1, 2))

	require.NoError(t, err)
	assert.NotEmpty(t, job.ID)
}

func TestStore_CreateMergeStackJob_RefusesASecondLiveJobForTheSameStack(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	_, err := store.CreateMergeStackJob(t.Context(), newJob(t, 1, 2, 3))
	require.NoError(t, err)

	_, err = store.CreateMergeStackJob(t.Context(), newJob(t, 2, 3, 4))

	assert.ErrorIs(t, err, dashboard.ErrMergeStackJobActive, "a shared member means the same stack")
}

func TestStore_CreateMergeStackJob_AllowsADifferentRepoWithTheSameNumbers(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	_, err := store.CreateMergeStackJob(t.Context(), newJob(t, 1, 2))
	require.NoError(t, err)
	other := newJob(t, 1, 2)
	other.Repo = "o/other"

	_, err = store.CreateMergeStackJob(t.Context(), other)

	assert.NoError(t, err)
}

func TestStore_CreateMergeStackJob_AllowsANewJobOnceTheOldOneIsFinal(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	first, err := store.CreateMergeStackJob(t.Context(), newJob(t, 1, 2))
	require.NoError(t, err)
	first.Status = dashboard.MergeStackFailed
	_, err = store.SaveMergeStackJob(t.Context(), first)
	require.NoError(t, err)

	_, err = store.CreateMergeStackJob(t.Context(), newJob(t, 1, 2))

	assert.NoError(t, err)
}

func TestStore_LiveMergeStackJobs_ListsOnlyJobsToResume(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	live, err := store.CreateMergeStackJob(t.Context(), newJob(t, 1, 2))
	require.NoError(t, err)
	done, err := store.CreateMergeStackJob(t.Context(), newJob(t, 5, 6))
	require.NoError(t, err)
	done.Status = dashboard.MergeStackDone
	_, err = store.SaveMergeStackJob(t.Context(), done)
	require.NoError(t, err)

	got, err := store.LiveMergeStackJobs(t.Context())

	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, live.ID, got[0].ID)
}

func TestStore_SaveMergeStackJob_ReportsAJobThatIsGone(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	job := newJob(t, 1, 2)
	job.ID = "nope"

	found, err := store.SaveMergeStackJob(t.Context(), job)

	require.NoError(t, err)
	assert.False(t, found)
}

func TestStore_PruneMergeStackJobs_DropsOldFinalJobsOnly(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	old, err := store.CreateMergeStackJob(t.Context(), newJob(t, 1, 2))
	require.NoError(t, err)
	at := jobTime.Add(-48 * time.Hour)
	old.Status, old.FinishedAt = dashboard.MergeStackDone, &at
	_, err = store.SaveMergeStackJob(t.Context(), old)
	require.NoError(t, err)
	live, err := store.CreateMergeStackJob(t.Context(), newJob(t, 5, 6))
	require.NoError(t, err)

	require.NoError(t, store.PruneMergeStackJobs(t.Context(), jobTime.Add(-24*time.Hour)))

	_, oldThere, err := store.MergeStackJob(t.Context(), old.ID)
	require.NoError(t, err)
	_, liveThere, err := store.MergeStackJob(t.Context(), live.ID)
	require.NoError(t, err)
	assert.False(t, oldThere)
	assert.True(t, liveThere)
}

func TestStore_Init_OnADatabaseThatPredatesMergeStackJobs_KeepsItsRowsAndAddsTheTable(t *testing.T) {
	t.Parallel()
	db := openMigratedDB(t)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	old := settings.NewStore(db, cipher)
	require.NoError(t, old.Init(t.Context()))
	require.NoError(t, old.EnableAutoUpdateBranch(t.Context(), "github", "alrayyes/a"))
	_, err = db.ExecContext(t.Context(), `DROP TABLE merge_stack_jobs`)
	require.NoError(t, err)

	upgraded := settings.NewStore(db, cipher)
	require.NoError(t, upgraded.Init(t.Context()))

	repos, err := upgraded.AutoUpdateBranchRepos(t.Context())
	require.NoError(t, err)
	assert.Contains(t, repos, settings.WebhookDeliveryKey("github", "alrayyes/a"), "the existing rows survive")
	_, err = upgraded.CreateMergeStackJob(t.Context(), newJob(t, 1, 2))
	assert.NoError(t, err, "the new table exists")
}

func TestStore_Init_KeepsAJobAcrossARestart(t *testing.T) {
	t.Parallel()
	db := openMigratedDB(t)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	first := settings.NewStore(db, cipher)
	require.NoError(t, first.Init(t.Context()))
	job, err := first.CreateMergeStackJob(t.Context(), newJob(t, 1, 2))
	require.NoError(t, err)

	restarted := settings.NewStore(db, cipher)
	require.NoError(t, restarted.Init(t.Context()))

	got, ok, err := restarted.MergeStackJob(t.Context(), job.ID)
	require.NoError(t, err)
	require.True(t, ok)
	assert.Equal(t, []int{1, 2}, got.Members)
}

func TestStore_CreateMergeStackJob_OnlyOneOfSeveralAtOnceForTheSameStackGetsIn(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	const tries = 16
	errs := make([]error, tries)
	job := newJob(t, 1, 2)
	var wg sync.WaitGroup
	for i := range tries {
		wg.Go(func() {
			_, errs[i] = store.CreateMergeStackJob(t.Context(), job)
		})
	}
	wg.Wait()

	created, refused := 0, 0
	for _, err := range errs {
		switch {
		case err == nil:
			created++
		case errors.Is(err, dashboard.ErrMergeStackJobActive):
			refused++
		default:
			t.Errorf("a concurrent create failed with %v, want it created or refused as active", err)
		}
	}
	assert.Equal(t, 1, created)
	assert.Equal(t, tries-1, refused)
}

func TestStore_SaveMergeStackJob_DoesNotReopenAFinalJob(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	job, err := store.CreateMergeStackJob(t.Context(), newJob(t, 1, 2))
	require.NoError(t, err)
	done := job
	at := jobTime.Add(time.Minute)
	done.Status, done.FinishedAt, done.UpdatedAt = dashboard.MergeStackFailed, &at, at
	found, err := store.SaveMergeStackJob(t.Context(), done)
	require.NoError(t, err)
	require.True(t, found)

	stale := job
	stale.Status, stale.Step = dashboard.MergeStackRunning, 1
	found, err = store.SaveMergeStackJob(t.Context(), stale)

	require.NoError(t, err)
	assert.False(t, found, "a final job takes no more saves")
	got, _, err := store.MergeStackJob(t.Context(), job.ID)
	require.NoError(t, err)
	assert.Equal(t, dashboard.MergeStackFailed, got.Status)
}
