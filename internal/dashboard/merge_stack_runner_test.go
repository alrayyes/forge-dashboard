package dashboard_test

import (
	"context"
	"path/filepath"
	"sync"
	"testing"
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
	return dashboard.Result{Health: healthyHealth(), PullRequests: s.rows}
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

func (s *stackSource) RetargetPullRequest(ctx context.Context, o, n string, number int, base string) error {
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
	job, found, err := r.store.MergeStackJob(t.Context(), id)
	require.NoError(t, err)
	require.True(t, found)

	return job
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

	assert.Eventually(t, func() bool { return rig.read(t, job.ID).Status == dashboard.MergeStackDone }, 5*time.Second, 10*time.Millisecond)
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
