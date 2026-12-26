package dashboard_test

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// memStackStore keeps jobs in memory, one copy per save, as a database would.
type memStackStore struct {
	jobs map[string]dashboard.MergeStackJob
}

func newMemStackStore(job dashboard.MergeStackJob) *memStackStore {
	return &memStackStore{jobs: map[string]dashboard.MergeStackJob{job.ID: job}}
}

func (m *memStackStore) SaveMergeStackJob(_ context.Context, job dashboard.MergeStackJob) (bool, error) {
	if _, ok := m.jobs[job.ID]; !ok {
		return false, nil
	}
	m.jobs[job.ID] = job

	return true, nil
}

// stackForge is a forge holding a stack. It records every write in order.
type stackForge struct {
	members map[int]*dashboard.StackMemberState
	calls   []string
	// mergeErr, readErr, retargetErr are returned by every merge, read, retarget.
	mergeErr, readErr, retargetErr error
	// queuedNumber is the member whose merge only puts it in the merge queue.
	queuedNumber int
	// afterMerge runs when a merge lands, as the forge's own side effects would.
	afterMerge func(number int)
}

func (f *stackForge) StackMember(_ context.Context, _, _ string, number int) (dashboard.StackMemberState, error) {
	if f.readErr != nil {
		return dashboard.StackMemberState{}, f.readErr
	}

	return *f.members[number], nil
}

func (f *stackForge) MergePullRequest(_ context.Context, _, _ string, number int, sha string) error {
	f.calls = append(f.calls, fmt.Sprintf("merge #%d@%s", number, sha))
	if f.mergeErr != nil {
		return f.mergeErr
	}
	if number == f.queuedNumber {
		return dashboard.ErrMergeQueued
	}
	f.members[number].Merged = true
	if f.afterMerge != nil {
		f.afterMerge(number)
	}

	return nil
}

func (f *stackForge) PullRequestBase(_ context.Context, _, _ string, number int) (string, error) {
	return f.members[number].Base, nil
}

func (f *stackForge) RetargetPullRequest(_ context.Context, _, _ string, number int, base string) (bool, error) {
	f.calls = append(f.calls, fmt.Sprintf("retarget #%d->%s", number, base))
	if f.retargetErr != nil {
		return true, f.retargetErr
	}
	if f.members[number].Base == base {
		return false, nil
	}
	f.members[number].Base = base

	return true, nil
}

func green(base string) *dashboard.StackMemberState {
	return &dashboard.StackMemberState{Base: base, HeadSHA: "sha", CI: dashboard.CISuccess}
}

// threeStack is #1 <- #2 <- #3 on main, all green.
func threeStack() *stackForge {
	return &stackForge{members: map[int]*dashboard.StackMemberState{
		1: green("main"), 2: green("feat-1"), 3: green("feat-2"),
	}}
}

var stackNow = time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)

func newStackJob() dashboard.MergeStackJob {
	return dashboard.MergeStackJob{
		ID: "job", Forge: dashboard.ForgeGitHub, Repo: "o/r", Base: "main",
		Members: []int{1, 2, 3}, Status: dashboard.MergeStackQueued, CreatedAt: stackNow,
	}
}

func advanceAll(t *testing.T, forge *stackForge, job dashboard.MergeStackJob) dashboard.MergeStackJob {
	t.Helper()
	store := newMemStackStore(job)
	m := dashboard.StackMerger{Store: store, Forge: forge, Now: func() time.Time { return stackNow }}
	for range 20 {
		next, err := m.Advance(t.Context(), job)
		require.NoError(t, err)
		if next.Status == dashboard.MergeStackDone || next.Status == dashboard.MergeStackRefused || next.Status == dashboard.MergeStackFailed || next.Equal(job) {
			return next
		}
		job = next
	}
	t.Fatal("the job never settled")

	return job
}

func TestStackMerger_MergesTheStackBottomFirstRetargetingEachChildAfterItsParent(t *testing.T) {
	t.Parallel()
	forge := threeStack()

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, []string{
		"merge #1@sha", "retarget #2->main",
		"merge #2@sha", "retarget #3->main",
		"merge #3@sha",
	}, forge.calls)
	assert.Equal(t, dashboard.MergeStackDone, job.Status)
}

func TestStackMerger_RetargetsEvenWhenTheForgeAlreadyDid(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.afterMerge = func(n int) {
		if n < 3 {
			forge.members[n+1].Base = "main"
		}
	}

	advanceAll(t, forge, newStackJob())

	assert.Contains(t, forge.calls, "retarget #2->main")
}

func TestStackMerger_WaitsWhileTheChildsChecksRun(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].CI = dashboard.CIPending

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, []string{"merge #1@sha", "retarget #2->main"}, forge.calls)
	assert.Equal(t, dashboard.MergeStackRunning, job.Status)
	assert.Equal(t, 1, job.Step, "it waits at the second member")
}

func TestStackMerger_StopsAtRedChecksAndSaysWhich(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].CI = dashboard.CIFailure

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, dashboard.MergeStackFailed, job.Status)
	assert.Equal(t, dashboard.ActionChecksFailing, job.Code)
	assert.Contains(t, job.Message, "#2")
	assert.NotContains(t, forge.calls, "merge #2@sha")
}

func TestStackMerger_StopsAtAConflict(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].Conflict = true

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, dashboard.ActionConflict, job.Code)
}

func TestStackMerger_RefusesAChildWithAutoMergeArmedAndDoesNotDisarmIt(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[3].AutoMergeArmed = true

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, dashboard.MergeStackRefused, job.Status)
	assert.Contains(t, job.Message, "#3")
	assert.Empty(t, forge.calls, "nothing is merged or changed")
}

func TestStackMerger_RefusesAChildThatArmsAutoMergeMidway(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.afterMerge = func(n int) {
		if n == 1 {
			forge.members[3].AutoMergeArmed = true
		}
	}

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, dashboard.MergeStackRefused, job.Status)
}

func TestStackMerger_ResumesAfterACrashWithoutMergingTwice(t *testing.T) {
	t.Parallel()
	// The merge of #1 landed, then the process died before it saved. The job
	// still says it is merging #1.
	forge := threeStack()
	forge.members[1].Merged = true
	job := newStackJob()
	job.Status, job.Phase, job.Step = dashboard.MergeStackRunning, dashboard.MergeStackMerging, 0

	advanceAll(t, forge, job)

	assert.NotContains(t, forge.calls, "merge #1@sha")
	assert.Contains(t, forge.calls, "retarget #2->main")
}

func TestStackMerger_ResumesTheRetargetOfAParentThatMerged(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[1].Merged = true
	job := newStackJob()
	job.Status, job.Phase, job.Step = dashboard.MergeStackRunning, dashboard.MergeStackRetargeting, 0

	advanceAll(t, forge, job)

	assert.Equal(t, "retarget #2->main", forge.calls[0], "the child is retargeted again, which is safe")
}

func TestStackMerger_BacksOffOnARateLimitAndSpendsNothingUntilItClears(t *testing.T) {
	t.Parallel()
	resets := stackNow.Add(10 * time.Minute)
	forge := threeStack()
	forge.mergeErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorRateLimited, Err: errors.New("limit"), RateLimit: &dashboard.RateLimit{Limit: 5000, ResetsAt: resets}}
	store := newMemStackStore(newStackJob())
	m := dashboard.StackMerger{Store: store, Forge: forge, Now: func() time.Time { return stackNow }}

	job, err := m.Advance(t.Context(), newStackJob())
	require.NoError(t, err)
	job, err = m.Advance(t.Context(), job)
	require.NoError(t, err)
	forge.calls = nil
	job, err = m.Advance(t.Context(), job)
	require.NoError(t, err)

	assert.Equal(t, dashboard.MergeStackRunning, job.Status)
	assert.Equal(t, dashboard.ActionRateLimited, job.Code)
	assert.Equal(t, "Rate limited", job.Message)
	require.NotNil(t, job.RetryAt)
	assert.Equal(t, resets, *job.RetryAt)
	assert.Empty(t, forge.calls, "no request while backing off")
}

func TestStackMerger_ContinuesOnceTheBackOffHasPassed(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	past := stackNow.Add(-time.Minute)
	job := newStackJob()
	job.Status, job.Phase, job.RetryAt, job.Code, job.Message = dashboard.MergeStackRunning, dashboard.MergeStackMerging, &past, dashboard.ActionRateLimited, "Rate limited"

	next := advanceAll(t, forge, job)

	assert.Equal(t, dashboard.MergeStackDone, next.Status)
	assert.Empty(t, next.Message, "the old wait is cleared")
	assert.Nil(t, next.RetryAt)
}

func TestStackMerger_AMergeTheForgeRefusesStopsTheJobWithItsReason(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.mergeErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: errors.New("no")}

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, dashboard.MergeStackFailed, job.Status)
	assert.Equal(t, dashboard.ActionPermission, job.Code)
}

func TestStackMerger_APullRequestClosedWithoutMergingStopsTheJob(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].Closed = true

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, dashboard.ActionAlreadyClosed, job.Code)
}

func TestStackMerger_PointsAChildTheForgeLeftOnTheParentsBranchBeforeMerging(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[1].Merged = true
	job := newStackJob()
	job.Status, job.Phase, job.Step = dashboard.MergeStackRunning, dashboard.MergeStackMerging, 1

	advanceAll(t, forge, job)

	assert.Equal(t, "retarget #2->main", forge.calls[0])
}

func TestStackMerger_ASavedJobThatWasCancelledIsLeftAlone(t *testing.T) {
	t.Parallel()
	store := &memStackStore{jobs: map[string]dashboard.MergeStackJob{}}
	forge := threeStack()
	m := dashboard.StackMerger{Store: store, Forge: forge, Now: func() time.Time { return stackNow }}

	_, err := m.Advance(t.Context(), newStackJob())

	assert.ErrorIs(t, err, dashboard.ErrMergeStackJobGone)
}

func TestNewMergeStackJob_NeedsTwoMembers(t *testing.T) {
	t.Parallel()

	_, err := dashboard.NewMergeStackJob(dashboard.ForgeGitHub, "o/r", "main", []int{1}, stackNow)

	assert.ErrorIs(t, err, dashboard.ErrMergeStackTooSmall)
}

func TestMergeStackJob_MergedCountsTheMembersBelowTheCurrentStep(t *testing.T) {
	t.Parallel()
	job := newStackJob()
	job.Status, job.Phase, job.Step = dashboard.MergeStackRunning, dashboard.MergeStackMerging, 2

	assert.Equal(t, 2, job.Merged())
}

func TestMergeStackJob_MergedCountsTheMemberThatMergedWhileItsChildIsRetargeted(t *testing.T) {
	t.Parallel()
	job := newStackJob()
	job.Status, job.Phase, job.Step = dashboard.MergeStackRunning, dashboard.MergeStackRetargeting, 1

	assert.Equal(t, 2, job.Merged())
}

func TestMergeStackJob_MergedIsEveryMemberOnceDone(t *testing.T) {
	t.Parallel()
	job := newStackJob()
	job.Status, job.Step = dashboard.MergeStackDone, 3

	assert.Equal(t, 3, job.Merged())
}

func TestAllowedActions_AChildIsNotLockedOnceItsParentHasMerged(t *testing.T) {
	t.Parallel()
	// The snapshot holds open pull requests only, so
	// when the parent merges, the child's StackedOn is gone with it.
	child := ghPR(func(p *dashboard.PullRequest) { p.Number, p.HeadBranch, p.BaseBranch = 2, "feat-2", "feat-1" })
	parent := ghPR(func(p *dashboard.PullRequest) { p.Number, p.HeadBranch, p.BaseBranch = 1, "feat-1", "main" })
	both := []dashboard.PullRequest{parent, child}
	dashboard.StackHistory{}.Annotate(both)
	require.NotNil(t, both[1].StackedOn, "locked while the parent is open")

	after := []dashboard.PullRequest{child}
	dashboard.StackHistory{}.Annotate(after)

	var merge dashboard.ActionAvailability
	for _, a := range dashboard.AllowedActions(after[0], nil) {
		if a.Action == dashboard.ActionMerge {
			merge = a
		}
	}
	assert.Nil(t, merge.Blocked)
}

// stepOnce advances job one call at a fixed clock and returns the result.
func stepOnce(t *testing.T, forge *stackForge, job dashboard.MergeStackJob) dashboard.MergeStackJob {
	t.Helper()
	m := dashboard.StackMerger{Store: newMemStackStore(job), Forge: forge, Now: func() time.Time { return stackNow }}
	next, err := m.Advance(t.Context(), job)
	require.NoError(t, err)

	return next
}

// runningAtMerge is a job on the merging phase of its first member.
func runningAtMerge() dashboard.MergeStackJob {
	job := newStackJob()
	job.Status, job.Phase = dashboard.MergeStackRunning, dashboard.MergeStackMerging

	return job
}

func TestStackMerger_StopsAtChecksThatWereCancelled(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].CI = dashboard.CICancelled

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, dashboard.ActionChecksFailing, job.Code)
}

func TestStackMerger_MergesTheBottomMemberThatHasNoChecks(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[1].CI = dashboard.CINone

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, dashboard.MergeStackDone, job.Status)
}

func TestStackMerger_ARateLimitWithNoResetWaitsFiveMinutes(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.mergeErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorRateLimited, Err: errors.New("limit")}

	job := stepOnce(t, forge, runningAtMerge())

	require.NotNil(t, job.RetryAt)
	assert.Equal(t, stackNow.Add(5*time.Minute), *job.RetryAt)
}

func TestStackMerger_ARateLimitWhoseResetHasPassedWaitsFiveMinutes(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.mergeErr = &dashboard.ClientError{
		Kind: dashboard.ForgeErrorRateLimited, Err: errors.New("limit"),
		RateLimit: &dashboard.RateLimit{Limit: 5000, ResetsAt: stackNow.Add(-time.Minute)},
	}

	job := stepOnce(t, forge, runningAtMerge())

	require.NotNil(t, job.RetryAt)
	assert.Equal(t, stackNow.Add(5*time.Minute), *job.RetryAt)
}

func TestStackMerger_AForgeThatIsDownIsAskedAgainInAMinute(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.mergeErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorUpstream, UpstreamStatus: 503, Err: errors.New("down")}

	job := stepOnce(t, forge, runningAtMerge())

	require.NotNil(t, job.RetryAt)
	assert.Equal(t, stackNow.Add(time.Minute), *job.RetryAt)
}

func TestStackMerger_AForgeThatCannotBeReachedIsAskedAgainInAMinute(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.mergeErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: errors.New("down")}

	job := stepOnce(t, forge, runningAtMerge())

	require.NotNil(t, job.RetryAt)
	assert.Equal(t, dashboard.ActionForgeUnreachable, job.Code)
}

func TestStackMerger_ATokenThatCouldNotBeRenewedWaits(t *testing.T) {
	t.Parallel()

	for _, kind := range []dashboard.ForgeErrorKind{
		dashboard.ForgeErrorSigninExpired, dashboard.ForgeErrorUnknown, dashboard.ForgeErrorUnauthorized,
	} {
		t.Run(string(kind), func(t *testing.T) {
			t.Parallel()
			forge := threeStack()
			forge.mergeErr = &dashboard.ClientError{Kind: kind, Err: errors.New("x"), TokenNotRenewed: true}

			job := stepOnce(t, forge, runningAtMerge())

			assert.Equal(t, dashboard.MergeStackRunning, job.Status)
			require.NotNil(t, job.RetryAt)
		})
	}
}

func TestStackMerger_AForgeThatIsDownLeavesTheJobRunning(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.mergeErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: errors.New("down")}

	job := stepOnce(t, forge, runningAtMerge())

	assert.Equal(t, dashboard.MergeStackRunning, job.Status)
}

func TestStackMerger_AReadThatFailsOnTheForgesSideWaitsAMinute(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.readErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: errors.New("down")}

	job := stepOnce(t, forge, runningAtMerge())

	require.NotNil(t, job.RetryAt)
	assert.Equal(t, stackNow.Add(time.Minute), *job.RetryAt)
}

func TestStackMerger_AReadThatFailsAtTheStartWaitsAMinuteAndStaysQueued(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.readErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: errors.New("down")}

	job := stepOnce(t, forge, newStackJob())

	assert.Equal(t, dashboard.MergeStackQueued, job.Status)
}

func TestStackMerger_ARetargetThatFailsOnTheForgesSideIsRetriedLater(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[1].Merged = true
	forge.retargetErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: errors.New("down")}
	job := runningAtMerge()
	job.Phase = dashboard.MergeStackRetargeting

	next := stepOnce(t, forge, job)

	assert.Equal(t, dashboard.MergeStackRetargeting, next.Phase, "it stays on the retarget")
	require.NotNil(t, next.RetryAt)
}

func TestStackMerger_ARetargetTheForgeRefusesIsAFailureToRetarget(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[1].Merged = true
	forge.retargetErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: errors.New("no")}
	job := runningAtMerge()
	job.Phase = dashboard.MergeStackRetargeting

	next := stepOnce(t, forge, job)

	assert.Equal(t, dashboard.MergeStackFailed, next.Status)
	assert.Contains(t, next.Message, "retarget #2")
}

func TestStackMerger_RefusesWhenAMiddleChildHasAutoMergeArmed(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].AutoMergeArmed = true

	job := advanceAll(t, forge, newStackJob())

	assert.Contains(t, job.Message, "#2")
}

func TestStackMerger_RefusesWithTheNotMergeableCode(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].AutoMergeArmed = true

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, dashboard.ActionNotMergeable, job.Code)
}

func TestStackMerger_MergesABottomMemberThatHasAutoMergeArmed(t *testing.T) {
	t.Parallel()
	// The refusal is for a child: the bottom member merges into the base
	// branch, which is what auto-merge on it would do too.
	forge := threeStack()
	forge.members[1].AutoMergeArmed = true

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, dashboard.MergeStackDone, job.Status)
}

func TestStackMerger_ADoneJobHasAFinishTime(t *testing.T) {
	t.Parallel()

	job := advanceAll(t, threeStack(), newStackJob())

	require.NotNil(t, job.FinishedAt)
	assert.Equal(t, stackNow, *job.FinishedAt)
}

func TestStackMerger_AFailedJobHasAFinishTime(t *testing.T) {
	t.Parallel()
	forge := threeStack()
	forge.members[2].Conflict = true

	job := advanceAll(t, forge, newStackJob())

	assert.NotNil(t, job.FinishedAt)
}

func TestStackMerger_AHeadThatMovedSinceItWasReadFailsTheJobWithoutMergingTheRest(t *testing.T) {
	t.Parallel()
	// The merge is pinned to the head it read. The forge refuses it when a
	// push landed in between, and the job stops rather than merge new code
	// nobody saw checked.
	forge := threeStack()
	forge.mergeErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errors.New("head branch was modified")}

	job := advanceAll(t, forge, newStackJob())

	assert.Equal(t, dashboard.MergeStackFailed, job.Status)
	assert.Equal(t, []string{"merge #1@sha"}, forge.calls)
}

// pendingFor is a job at the second member, whose checks have run for waited.
func pendingFor(t *testing.T, waited time.Duration) dashboard.MergeStackJob {
	t.Helper()

	return atSecondMember(t, dashboard.CIPending, waited)
}

// atSecondMember is a job at the second member, retargeted waited ago, whose
// checks read as ci.
func atSecondMember(t *testing.T, ci dashboard.CIStatus, waited time.Duration) dashboard.MergeStackJob {
	t.Helper()
	forge := threeStack()
	forge.members[2].CI, forge.members[2].Base = ci, "main"
	job := newStackJob()
	job.Status, job.Phase, job.Step = dashboard.MergeStackRunning, dashboard.MergeStackMerging, 1
	job.UpdatedAt = stackNow.Add(-waited)
	store := newMemStackStore(job)
	m := dashboard.StackMerger{Store: store, Forge: forge, Now: func() time.Time { return stackNow }}
	next, err := m.Advance(t.Context(), job)
	require.NoError(t, err)

	return next
}

func TestStackMerger_KeepsWaitingForChecksThatAreStillWithinTheBound(t *testing.T) {
	t.Parallel()

	job := pendingFor(t, dashboard.MergeStackChecksWait-time.Minute)

	assert.Equal(t, dashboard.MergeStackRunning, job.Status)
}

func TestStackMerger_FailsAJobWhoseChecksNeverFinish(t *testing.T) {
	t.Parallel()

	job := pendingFor(t, dashboard.MergeStackChecksWait+time.Minute)

	assert.Equal(t, dashboard.MergeStackFailed, job.Status)
}

func TestStackMerger_SaysWhichMemberItWaitedOnWhenTheChecksNeverFinish(t *testing.T) {
	t.Parallel()

	job := pendingFor(t, dashboard.MergeStackChecksWait+time.Minute)

	assert.Contains(t, job.Message, "#2")
}

func TestStackMerger_GivesTheChecksFailingCodeWhenTheyNeverFinish(t *testing.T) {
	t.Parallel()

	job := pendingFor(t, dashboard.MergeStackChecksWait+time.Minute)

	assert.Equal(t, dashboard.ActionChecksFailing, job.Code)
}

// A retarget starts the checks again, and a forge may not have listed the new
// run yet. Until it had time to, no checks at all is not read as none to wait for.
func TestStackMerger_DoesNotTakeNoChecksRightAfterARetargetAsNoneToWaitFor(t *testing.T) {
	t.Parallel()

	job := atSecondMember(t, dashboard.CINone, time.Second)

	assert.Equal(t, 1, job.Step, "it holds at the second member")
}

func TestStackMerger_MergesAChildWithNoChecksOnceTheForgeHadTimeToStartThem(t *testing.T) {
	t.Parallel()

	job := atSecondMember(t, dashboard.CINone, dashboard.MergeStackSettle+time.Second)

	assert.Equal(t, dashboard.MergeStackRetargeting, job.Phase, "it merged and moved on to retarget the next")
}
