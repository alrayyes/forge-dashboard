package dashboard_test

import (
	"context"
	"fmt"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// stackSource is a GitHub holding the stack of a stackForge.
type stackSource struct {
	mu    sync.Mutex
	forge *stackForge
	// rows are the pull requests Fetch lists, and reads counts the member reads.
	rows  []dashboard.PullRequest
	reads int
}

func (s *stackSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *stackSource) Fetch(context.Context) dashboard.Result {
	s.mu.Lock()
	defer s.mu.Unlock()

	return dashboard.Result{Health: healthyHealth(), PullRequests: s.rows}
}

// publish changes what the forge says of member number and what the board lists.
func (s *stackSource) publish(number int, ci dashboard.CIStatus, rows ...dashboard.PullRequest) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.forge.members[number].CI = ci
	s.rows = rows
}

func (s *stackSource) ReadStackMember(ctx context.Context, o, n string, number int) (dashboard.StackMemberState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reads++
	st, err := s.forge.StackMember(ctx, o, n, number)
	st.CI = ""

	return st, err
}

func (s *stackSource) ReadStackMemberChecks(_ context.Context, _, _ string, number int, _ dashboard.StackMemberState) (dashboard.CIStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.forge.members[number].CI, nil
}

func (s *stackSource) MergePullRequest(ctx context.Context, o, n string, number int, sha string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.forge.MergePullRequest(ctx, o, n, number, sha)
}

func (s *stackSource) PullRequestBase(ctx context.Context, o, n string, number int) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.forge.PullRequestBase(ctx, o, n, number)
}

func (s *stackSource) RetargetPullRequest(ctx context.Context, o, n string, number int, base string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.forge.RetargetPullRequest(ctx, o, n, number, base)
}

type stackRig struct {
	src   *stackSource
	agg   *dashboard.Aggregator
	store *settings.Store
}

func newStackRig(t *testing.T, forge *stackForge, rows ...dashboard.PullRequest) *stackRig {
	t.Helper()
	store := openQueueStore(t, filepath.Join(t.TempDir(), "app.db"))
	clock := &fakeClock{t: queueT0}
	src := &stackSource{forge: forge, rows: rows}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(clock.now))
	agg.EnableMergeStacks(store)
	agg.Refresh(t.Context())

	return &stackRig{src: src, agg: agg, store: store}
}

func (r *stackRig) create(t *testing.T) dashboard.MergeStackJob {
	t.Helper()
	job, err := dashboard.NewMergeStackJob(dashboard.ForgeGitHub, "o/r", "main", []int{1, 2, 3}, queueT0)
	require.NoError(t, err)
	job, err = r.store.CreateMergeStackJob(t.Context(), job)
	require.NoError(t, err)

	return job
}

func (r *stackRig) read(t *testing.T, id string) dashboard.MergeStackJob {
	t.Helper()
	job, err := r.tryRead(t, id)
	require.NoError(t, err)

	return job
}

// tryRead returns the read error instead of failing, so it is safe to call from
// the goroutine that assert.Eventually runs its condition on.
func (r *stackRig) tryRead(t *testing.T, id string) (dashboard.MergeStackJob, error) {
	t.Helper()
	job, found, err := r.store.MergeStackJob(t.Context(), id)
	if err != nil {
		return dashboard.MergeStackJob{}, fmt.Errorf("read merge stack job %q: %w", id, err)
	}
	if !found {
		return dashboard.MergeStackJob{}, fmt.Errorf("merge stack job %q not found", id)
	}

	return job, nil
}

// eventually polls cond against the job until it holds. A read error makes the
// condition false and is reported from the test goroutine after the wait, so a
// failed wait shows the real cause instead of crashing a finished test.
func (r *stackRig) eventually(t *testing.T, id string, cond func(dashboard.MergeStackJob) bool, wait time.Duration) {
	t.Helper()
	var lastErr atomic.Pointer[error]
	ok := assert.Eventually(t, func() bool {
		job, err := r.tryRead(t, id)
		if err != nil {
			lastErr.Store(&err)

			return false
		}
		lastErr.Store(nil)

		return cond(job)
	}, wait, 10*time.Millisecond)
	if !ok {
		if err := lastErr.Load(); err != nil {
			require.NoError(t, *err, "last read of merge stack job %s", id)
		}
		t.FailNow()
	}
}

func TestProcessMergeStacks_MergesAReadyStackInOnePass(t *testing.T) {
	t.Parallel()
	rig := newStackRig(t, threeStack())
	job := rig.create(t)

	rig.agg.ProcessMergeStacks(t.Context())

	assert.Equal(t, dashboard.MergeStackDone, rig.read(t, job.ID).Status)
}

func TestProcessMergeStacks_MergesBottomFirstRetargetingBetween(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	rig := newStackRig(t, forge)
	rig.create(t)

	rig.agg.ProcessMergeStacks(t.Context())

	assert.Equal(t, []string{
		"merge #1@sha", "retarget #2->main", "merge #2@sha", "retarget #3->main", "merge #3@sha",
	}, forge.calls)
}

func TestProcessMergeStacks_StopsAtAMemberWhoseChecksRun(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].CI = dashboard.CIPending
	rig := newStackRig(t, forge)
	job := rig.create(t)

	rig.agg.ProcessMergeStacks(t.Context())

	assert.Equal(t, dashboard.MergeStackRunning, rig.read(t, job.ID).Status)
}

func TestProcessMergeStacks_ALaterPassResumesTheJob(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].CI = dashboard.CIPending
	rig := newStackRig(t, forge)
	job := rig.create(t)
	rig.agg.ProcessMergeStacks(t.Context())
	forge.members[2].CI = dashboard.CISuccess

	rig.agg.ProcessMergeStacks(t.Context())

	assert.Equal(t, dashboard.MergeStackDone, rig.read(t, job.ID).Status)
}

func TestRunMergeStacks_StartsAJobWhenToldOneWasCreated(t *testing.T) {
	t.Parallel()
	rig := newStackRig(t, threeStack())
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	go rig.agg.RunMergeStacks(ctx)
	job := rig.create(t)

	rig.agg.MergeStacksChanged()

	rig.eventually(t, job.ID, func(j dashboard.MergeStackJob) bool { return j.Status == dashboard.MergeStackDone }, 5*time.Second)
}

// The checks of #2 are known to run from the webhooks, so looking again costs
// no request until the board says they are over.
func TestProcessMergeStacks_ARunningCheckOnTheBoardCostsNoRead(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].CI = dashboard.CIPending
	row := dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 2, HeadSHA: "sha", BaseBranch: "main", CI: dashboard.CIPending}
	rig := newStackRig(t, forge, row)
	rig.create(t)
	rig.agg.ProcessMergeStacks(t.Context())
	before := rig.src.reads

	rig.agg.ProcessMergeStacks(t.Context())

	assert.Equal(t, before, rig.src.reads)
}

// A forge that retargets a child itself once its parent's branch is deleted,
// and one that leaves it pointing at the deleted branch, both end with the
// whole stack merged into main and every child told where to point.
func TestProcessMergeStacks_ForgeThatRetargetsOnItsOwn(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.afterMerge = func(n int) {
		if child, ok := forge.members[n+1]; ok {
			child.Base = "main"
		}
	}
	rig := newStackRig(t, forge)
	job := rig.create(t)

	rig.agg.ProcessMergeStacks(t.Context())

	assert.Equal(t, dashboard.MergeStackDone, rig.read(t, job.ID).Status)
}

func TestProcessMergeStacks_ForgeThatDoesNotRetarget(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	rig := newStackRig(t, forge)
	job := rig.create(t)

	rig.agg.ProcessMergeStacks(t.Context())

	assert.Equal(t, "main", forge.members[3].Base)
	assert.Equal(t, dashboard.MergeStackDone, rig.read(t, job.ID).Status)
}

func TestProcessMergeStacks_AlwaysAsksForTheRetargetEvenWhenTheForgeDidIt(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.afterMerge = func(n int) {
		if child, ok := forge.members[n+1]; ok {
			child.Base = "main"
		}
	}
	rig := newStackRig(t, forge)
	rig.create(t)

	rig.agg.ProcessMergeStacks(t.Context())

	assert.Contains(t, forge.calls, "retarget #2->main")
}

// The webhooks keep the board current, so the board saying the checks of the
// member a job waits on are over is what runs the job, not a timer.
func TestRunMergeStacks_RunsAWaitingJobWhenTheBoardSaysItsChecksAreOver(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].CI = dashboard.CIPending
	row := dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 2, HeadSHA: "sha", BaseBranch: "main", CI: dashboard.CIPending}
	rig := newStackRig(t, forge, row)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	go rig.agg.RunMergeStacks(ctx)
	job := rig.create(t)
	rig.agg.MergeStacksChanged()
	rig.eventually(t, job.ID, func(j dashboard.MergeStackJob) bool { return j.Step == 1 }, 5*time.Second)

	done := row
	done.CI = dashboard.CISuccess
	rig.src.publish(2, dashboard.CISuccess, done)
	rig.agg.Refresh(ctx)

	rig.eventually(t, job.ID, func(j dashboard.MergeStackJob) bool { return j.Status == dashboard.MergeStackDone }, 5*time.Second)
}

func TestProcessMergeStacks_AFinishedJobDoesNotPromptASnapshot(t *testing.T) {
	t.Parallel()
	rig := newStackRig(t, threeStack())
	rig.create(t)
	rig.agg.ProcessMergeStacks(t.Context())
	snaps, stop := rig.agg.Subscribe()
	defer stop()

	rig.agg.ProcessMergeStacks(t.Context())

	assert.Empty(t, snaps)
}

// A forge that holds no client for a job ends it with a reason, rather than a
// warning every pass for ever.
func TestProcessMergeStacks_AJobOnAForgeThatCannotServeItFailsWithAReason(t *testing.T) {
	t.Parallel()
	rig := newStackRig(t, threeStack())
	job, err := dashboard.NewMergeStackJob(dashboard.ForgeForgejo, "o/r", "main", []int{1, 2}, queueT0)
	require.NoError(t, err)
	job, err = rig.store.CreateMergeStackJob(t.Context(), job)
	require.NoError(t, err)

	rig.agg.ProcessMergeStacks(t.Context())

	got := rig.read(t, job.ID)
	assert.Equal(t, dashboard.MergeStackFailed, got.Status)
	assert.Equal(t, dashboard.ActionNotMergeable, got.Code)
}

// A pass does at most mergeStackMaxSteps, so a long stack takes more than one,
// and the runner starts the next at once and says so.
func TestRunMergeStacks_ALongStackFinishesAcrossPasses(t *testing.T) {
	t.Parallel()
	// Time is fake in the bubble and only moves once every goroutine is blocked,
	// so the wait below cannot run out while the runner still has work to do.
	synctest.Test(t, func(t *testing.T) {
		members, forge := make([]int, 0, 100), &stackForge{members: map[int]*dashboard.StackMemberState{}}
		for n := 1; n <= 100; n++ {
			members = append(members, n)
			base := "main"
			if n > 1 {
				base = "feat-" + strconv.Itoa(n-1)
			}
			forge.members[n] = green(base)
		}
		rig := newStackRig(t, forge)
		job, err := dashboard.NewMergeStackJob(dashboard.ForgeGitHub, "o/r", "main", members, queueT0)
		require.NoError(t, err)
		job, err = rig.store.CreateMergeStackJob(t.Context(), job)
		require.NoError(t, err)
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go rig.agg.RunMergeStacks(ctx)

		rig.agg.MergeStacksChanged()

		rig.eventually(t, job.ID, func(j dashboard.MergeStackJob) bool { return j.Status == dashboard.MergeStackDone }, 10*time.Second)
	})
}
