package settings_test

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// scheduleSource is a forge with a repository that has a scheduled workflow,
// o/a, and one that has none, o/b. It counts what is asked of it.
type scheduleSource struct {
	mu      sync.Mutex
	asked   map[string]int
	tip     string
	limit   *dashboard.RateLimit
	listErr error
	runErr  error
	// repos is what the forge has, and broken the names that always fail.
	repos  []string
	broken []string
	// runsBroken are repositories with several workflows whose runs can
	// never be listed.
	runsBroken []string
	// workflow is o/a's in place of the nightly one, last its newest scheduled
	// run in place of a cancelled one, and neverRan has it with none.
	workflow *dashboard.WorkflowSchedule
	last     *dashboard.ScheduleRun
	neverRan bool
	hand     *dashboard.ScheduleRun
	handErr  error
}

func newScheduleSource() *scheduleSource {
	return &scheduleSource{asked: map[string]int{}, tip: "t1", repos: []string{"o/a", "o/b"}}
}

func (s *scheduleSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *scheduleSource) Fetch(context.Context) dashboard.Result {
	out := dashboard.Result{Health: dashboard.ForgeHealth{Forge: s.Forge(), Reachable: true, RepoCount: len(s.repos), RateLimitREST: s.limit}}
	for _, repo := range s.repos {
		out.Repos = append(out.Repos, dashboard.Repo{Forge: s.Forge(), FullName: repo})
		out.MainBranches = append(out.MainBranches, dashboard.MainBranch{Forge: s.Forge(), FullName: repo, Branch: "trunk", Tip: s.tip})
	}

	return out
}

func (s *scheduleSource) ReadsSchedules() bool { return true }

func (s *scheduleSource) ListWorkflowSchedules(_ context.Context, owner, name string) ([]dashboard.WorkflowSchedule, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.asked["list "+owner+"/"+name]++
	if s.listErr != nil {
		return nil, s.listErr
	}
	if slices.Contains(s.broken, name) {
		return nil, assert.AnError
	}
	if slices.Contains(s.runsBroken, name) {
		var many []dashboard.WorkflowSchedule
		for _, file := range []string{"1.yml", "2.yml", "3.yml", "4.yml"} {
			wf := nightly("0 3 * * *")
			wf.File = file
			many = append(many, wf)
		}

		return many, nil
	}
	if name != "a" {
		return nil, nil
	}

	if s.workflow != nil {
		return []dashboard.WorkflowSchedule{*s.workflow}, nil
	}

	return []dashboard.WorkflowSchedule{nightly("0 3 * * *")}, nil
}

func (s *scheduleSource) LastScheduledRun(_ context.Context, owner, name, _ string) (*dashboard.ScheduleRun, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.asked["run "+owner+"/"+name]++
	if slices.Contains(s.runsBroken, name) {
		return nil, assert.AnError
	}
	if s.runErr != nil {
		return nil, s.runErr
	}

	switch {
	case s.last != nil:
		return s.last, nil
	case s.neverRan || (s.workflow != nil && s.last == nil):
		return nil, nil //nolint:nilnil // no scheduled run
	}

	return &dashboard.ScheduleRun{ID: 7, Status: dashboard.ScheduleRunCancelled}, nil
}

func (s *scheduleSource) LastHandRun(_ context.Context, owner, name, _, branch string, _ time.Time) (*dashboard.ScheduleRun, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.asked["hand "+owner+"/"+name]++
	s.asked["hand on "+branch]++
	if s.handErr != nil {
		return nil, s.handErr
	}

	return s.hand, nil
}

func (s *scheduleSource) count(what string) int {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.asked[what]
}

func collectOf(t *testing.T, source *scheduleSource) (*dashboard.Aggregator, *settings.Store) {
	t.Helper()
	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(t.Context())

	return agg, newTestStore(t)
}

func TestCollectSchedules_ReadsWorkflowsAndRunsWithoutAWebhook(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	agg, store := collectOf(t, source)

	agg.CollectSchedules(t.Context(), store)

	got := onlySchedule(t, store)
	assert.Equal(t, "o/a", got.Repo)
	require.NotNil(t, got.LastRun)
	assert.Equal(t, dashboard.ScheduleRunCancelled, got.LastRun.Status)
	reads, err := store.ScheduleReads(t.Context())
	require.NoError(t, err)
	assert.Len(t, reads, 2)
}

func TestCollectSchedules_RemembersARepositoryHasNone(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	agg, store := collectOf(t, source)

	agg.CollectSchedules(t.Context(), store)
	agg.CollectSchedules(t.Context(), store)

	assert.Equal(t, 1, source.count("list o/b"), "nothing was pushed")
	assert.Equal(t, 2, source.count("list o/a"))
	assert.Equal(t, 2, source.count("run o/a"))

	source.tip = "t2"
	agg.Refresh(t.Context())
	agg.CollectSchedules(t.Context(), store)

	assert.Equal(t, 2, source.count("list o/b"))
}

func TestCollectSchedules_WithTheBudgetSpent_AsksNothing(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	agg, store := collectOf(t, source)
	agg.CollectSchedules(t.Context(), store)
	source.limit = &dashboard.RateLimit{Limit: 5000, Remaining: 1, ResetsAt: time.Now().Add(time.Hour)}
	agg.Refresh(t.Context())

	agg.CollectSchedules(t.Context(), store)

	assert.Equal(t, 1, source.count("list o/a"))
	assert.Equal(t, 1, source.count("run o/a"))
	got := onlySchedule(t, store)
	assert.Equal(t, dashboard.ScheduleBudgetSpent, got.RunReason)
	assert.NotNil(t, got.LastRun)
}

func TestCollectSchedules_KeepsWhatItHadWhenAReadFails(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		listErr error
		runErr  error
		want    dashboard.ScheduleReason
	}{
		{"the workflows", assert.AnError, nil, dashboard.ScheduleReadFailed},
		{"the run", nil, assert.AnError, dashboard.ScheduleReadFailed},
		{"a run out of reach", nil, dashboard.ErrScheduledRunOutOfReach, dashboard.ScheduleRunOutOfReach},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			source := newScheduleSource()
			agg, store := collectOf(t, source)
			agg.CollectSchedules(t.Context(), store)
			source.listErr, source.runErr = tt.listErr, tt.runErr

			agg.CollectSchedules(t.Context(), store)

			got := onlySchedule(t, store)
			assert.Equal(t, tt.want, got.RunReason)
			require.NotNil(t, got.LastRun)
			assert.EqualValues(t, 7, got.LastRun.ID)
		})
	}
}

func TestCollectSchedules_RepositoriesThatKeepFailingDoNotStarveTheRest(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	source.repos = []string{"o/x", "o/y", "o/z", "o/a", "o/b"}
	source.broken = []string{"x", "y", "z"}
	agg, store := collectOf(t, source)

	agg.CollectSchedules(t.Context(), store)
	agg.CollectSchedules(t.Context(), store)

	assert.Equal(t, 1, source.count("list o/a"))
	assert.Equal(t, 1, source.count("list o/b"))
	assert.Equal(t, "o/a", onlySchedule(t, store).Repo)
}

func TestCollectSchedules_ARunsListThatAlwaysFailsDoesNotStopLaterRepositories(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	source.repos = []string{"o/z", "o/a"}
	source.runsBroken = []string{"z"}
	agg, store := collectOf(t, source)

	agg.CollectSchedules(t.Context(), store)

	assert.Equal(t, 4, source.count("run o/z"))
	assert.Equal(t, 1, source.count("run o/a"))
}

func TestCollectSchedules_ARateLimitRefusalIsTheBudget(t *testing.T) {
	t.Parallel()
	limited := &dashboard.ClientError{Kind: dashboard.ForgeErrorRateLimited, Err: assert.AnError}

	t.Run("listing the workflows", func(t *testing.T) {
		t.Parallel()
		source := newScheduleSource()
		source.listErr = limited
		agg, store := collectOf(t, source)

		agg.CollectSchedules(t.Context(), store)

		assert.Equal(t, 1, source.count("list o/a")+source.count("list o/b"), "the owner is not asked again")
		reads, err := store.ScheduleReads(t.Context())
		require.NoError(t, err)
		require.Len(t, reads, 2)
		for _, read := range reads {
			assert.Equal(t, dashboard.ScheduleBudgetSpent, read.Reason)
		}
	})

	t.Run("reading a run", func(t *testing.T) {
		t.Parallel()
		source := newScheduleSource()
		source.runErr = limited
		agg, store := collectOf(t, source)

		agg.CollectSchedules(t.Context(), store)

		assert.Equal(t, dashboard.ScheduleBudgetSpent, onlySchedule(t, store).RunReason)
		assert.Zero(t, source.count("list o/b"))
	})
}

func TestCollectSchedules_LeavesAnIgnoredRepositoryAlone(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	agg, store := collectOf(t, source)
	require.NoError(t, store.IgnoreRepo(t.Context(), "github", "o/a", true, false))

	agg.CollectSchedules(t.Context(), store)

	assert.Zero(t, source.count("list o/a"))
	assert.Equal(t, 1, source.count("list o/b"))
}

func TestCollectSchedules_AForgeThatKeepsFailingIsGivenUpOn(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	source.listErr = assert.AnError
	agg, store := collectOf(t, source)

	agg.CollectSchedules(t.Context(), store)

	reads, err := store.ScheduleReads(t.Context())
	require.NoError(t, err)
	require.Len(t, reads, 2)
	for _, read := range reads {
		assert.Equal(t, dashboard.ScheduleReadFailed, read.Reason)
		assert.Zero(t, read.ReadAt)
	}
}
