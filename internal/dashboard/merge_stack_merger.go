package dashboard

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
)

// StackMemberState is what one member of a stack looks like on the forge right
// now, read fresh by the job before it acts on the member. The adapter that
// fills it must report CIPending for a head whose checks began before the base
// branch changed: a retarget starts them again, and the job must not merge on
// the result of the run against the old base.
type StackMemberState struct {
	Merged bool
	// Closed is a pull request closed without merging.
	Closed bool
	// Base is the branch it targets.
	Base string
	// HeadSHA is the commit the merge is pinned to.
	HeadSHA string
	CI      CIStatus
	// Conflict is a merge conflict the forge has confirmed.
	Conflict bool
	// AutoMergeArmed is the forge's own auto-merge being on. The job refuses
	// such a child and never turns it off.
	AutoMergeArmed bool
}

// StackMergeForge is what a job needs from one forge: read a member, merge it,
// and retarget its child. A forge client already is the last two
// (PullRequestMerger, PullRequestRetargeter).
type StackMergeForge interface {
	PullRequestMerger
	PullRequestRetargeter
	StackMember(ctx context.Context, owner, name string, number int) (StackMemberState, error)
}

// MergeStackStore saves a job's progress. It reports false when the job is no
// longer stored, so one that was removed stays gone. settings.Store satisfies it.
type MergeStackStore interface {
	SaveMergeStackJob(ctx context.Context, job MergeStackJob) (bool, error)
}

// mergeStackRetry is how long a job leaves a forge that failed on its own side
// before asking again, and mergeStackRateLimitedRetry the wait on a rate limit
// whose reset the forge didn't give.
const (
	mergeStackRetry            = time.Minute
	mergeStackRateLimitedRetry = 5 * time.Minute
	// MergeStackChecksWait is how long a job waits for the checks of one member
	// before it ends as failed. The wait counts from the job's last progress, so
	// it is the same after a restart. Without a bound, a check that never
	// reports would hold the stack for good.
	MergeStackChecksWait = 2 * time.Hour
	// MergeStackSettle is how long after a child was retargeted a read of no
	// checks at all is not believed: the forge may not have started them yet.
	MergeStackSettle = 2 * time.Minute
)

// StackMerger advances a merge-stack job one step at a time. Every call reads
// what it needs from the forge first and saves before it returns, so the job
// can be run again from the store after a crash at any point without merging a
// member twice: a member already merged is skipped, and the retarget is
// idempotent.
type StackMerger struct {
	Store MergeStackStore
	Forge StackMergeForge
	Now   func() time.Time
	// Merges is marked while a member merges. Nil marks nothing.
	Merges *MergesInFlight
}

// Advance does the next piece of work for job and returns the job as saved.
// A final job, and one backing off until later, come back unchanged and cost no
// request. A job still waiting (for checks) also comes back unchanged.
func (m StackMerger) Advance(ctx context.Context, job MergeStackJob) (MergeStackJob, error) {
	if job.Status.Final() || (job.RetryAt != nil && m.Now().Before(*job.RetryAt)) {
		return job, nil
	}
	if job.Status == MergeStackQueued {
		return m.start(ctx, job)
	}
	if job.Phase == MergeStackRetargeting {
		return m.retarget(ctx, job)
	}

	return m.merge(ctx, job)
}

// start checks the stack is one the job merges, then begins at the bottom.
func (m StackMerger) start(ctx context.Context, job MergeStackJob) (MergeStackJob, error) {
	owner, name, _ := strings.Cut(job.Repo, "/")
	for _, n := range job.Members[1:] {
		st, err := m.Forge.StackMember(ctx, owner, name, n)
		if err != nil {
			return m.backOff(ctx, job, n, err, merging)
		}
		if st.AutoMergeArmed {
			return m.refuseArmed(ctx, job, n)
		}
	}
	job.Status, job.Phase, job.Step = MergeStackRunning, MergeStackMerging, 0

	return m.progress(ctx, job)
}

func (m StackMerger) merge(ctx context.Context, job MergeStackJob) (MergeStackJob, error) {
	owner, name, _ := strings.Cut(job.Repo, "/")
	n := job.Members[job.Step]
	st, err := m.Forge.StackMember(ctx, owner, name, n)
	if err != nil {
		return m.backOff(ctx, job, n, err, merging)
	}

	switch {
	case st.Merged:
		return m.merged(ctx, job)
	case st.Closed:
		return m.fail(ctx, job, ActionAlreadyClosed, fmt.Sprintf("#%d was closed without merging.", n))
	case job.Step > 0 && st.AutoMergeArmed:
		return m.refuseArmed(ctx, job, n)
	case job.Step > 0 && st.Base != job.Base:
		// The forge didn't retarget it, or not yet. Asking again is free.
		if _, err := m.Forge.RetargetPullRequest(ctx, owner, name, n, job.Base); err != nil {
			return m.backOff(ctx, job, n, err, retargeting)
		}

		return m.progress(ctx, job)
	case st.Conflict:
		return m.fail(ctx, job, ActionConflict, fmt.Sprintf("#%d has conflicts. Resolve them on the forge, then merge the rest by hand.", n))
	case m.checksHold(job, st) != holdNone:
		return m.holdOnChecks(ctx, job, n, st)
	}

	free, err := m.mergeMarked(ctx, job, owner, name, n, st.HeadSHA)
	if !free {
		// A click or the background pass is merging it; the next pass looks again.
		return job, nil
	}
	if errors.Is(err, ErrMergeQueued) {
		return m.queued(ctx, job, n)
	}
	if err != nil {
		return m.backOff(ctx, job, n, err, merging)
	}

	return m.merged(ctx, job)
}

// queued ends the job at member n, which is in the merge queue but not merged,
// so no child may be pointed at the base yet. With no member above it there is
// nothing left to do, and the job is done with n still to merge.
func (m StackMerger) queued(ctx context.Context, job MergeStackJob, n int) (MergeStackJob, error) {
	if job.Step < len(job.Members)-1 {
		return m.fail(ctx, job, ActionNotMergeable, fmt.Sprintf("#%d was added to the merge queue. Merge what's left of the stack once it has merged.", n))
	}
	at := m.Now().UTC()
	job.Status, job.Phase, job.Code, job.RetryAt, job.FinishedAt = MergeStackDone, "", "", nil, &at
	job.Message = fmt.Sprintf("#%d was added to the merge queue. It merges if its checks pass there, and its row says so if the queue drops it.", n)

	return m.save(ctx, job)
}

// mergeMarked merges member n with its marker held for the call only, released
// even when the call panics. free is false when it was already marked.
func (m StackMerger) mergeMarked(ctx context.Context, job MergeStackJob, owner, name string, n int, sha string) (free bool, err error) {
	release, free := m.Merges.Begin(job.Forge, job.Repo, n)
	if !free {
		return false, nil
	}
	defer release()
	err = m.Forge.MergePullRequest(ctx, owner, name, n, sha)

	return true, err //nolint:wrapcheck // backOff classifies the forge's own error as is
}

// hold is what the checks of a member ask of the job.
type hold int

const (
	holdNone hold = iota
	// holdWait is checks still to come, or no checks that can't be believed yet.
	holdWait
	holdFail
	holdTimeout
)

// checksHold says what the checks on st ask of job.
func (m StackMerger) checksHold(job MergeStackJob, st StackMemberState) hold {
	waited := m.Now().Sub(job.UpdatedAt)
	switch {
	case st.CI == CIFailure || st.CI == CICancelled:
		return holdFail
	case st.CI == CIPending && waited > MergeStackChecksWait:
		return holdTimeout
	case st.CI == CIPending, st.CI == CINone && job.Step > 0 && waited < MergeStackSettle:
		return holdWait
	}

	return holdNone
}

// holdOnChecks ends job for checks that failed or never finished, or leaves it
// waiting.
func (m StackMerger) holdOnChecks(ctx context.Context, job MergeStackJob, n int, st StackMemberState) (MergeStackJob, error) {
	switch m.checksHold(job, st) { //nolint:exhaustive // holdNone and holdWait leave the job as it is
	case holdFail:
		return m.fail(ctx, job, ActionChecksFailing, fmt.Sprintf("The checks on #%d are not passing.", n))
	case holdTimeout:
		return m.fail(ctx, job, ActionChecksFailing, fmt.Sprintf("The checks on #%d did not finish within %s.", n, MergeStackChecksWait))
	}

	return job, nil
}

// merged records that the member at the current step is merged.
func (m StackMerger) merged(ctx context.Context, job MergeStackJob) (MergeStackJob, error) {
	if job.Step == len(job.Members)-1 {
		job.Status, job.Phase, job.Step = MergeStackDone, "", len(job.Members)
		at := m.Now().UTC()
		job.FinishedAt = &at

		return m.progress(ctx, job)
	}
	job.Phase = MergeStackRetargeting

	return m.progress(ctx, job)
}

// retarget points the child of the member that merged at the base branch. It
// does so every time, whatever the forge did, and never relies on the branch
// being deleted: a branch another open pull request targets is kept.
func (m StackMerger) retarget(ctx context.Context, job MergeStackJob) (MergeStackJob, error) {
	owner, name, _ := strings.Cut(job.Repo, "/")
	child := job.Members[job.Step+1]
	if _, err := m.Forge.RetargetPullRequest(ctx, owner, name, child, job.Base); err != nil {
		return m.backOff(ctx, job, child, err, retargeting)
	}
	job.Step++
	job.Phase = MergeStackMerging

	return m.progress(ctx, job)
}

// progress saves job as having moved on, with no wait or reason left over.
func (m StackMerger) progress(ctx context.Context, job MergeStackJob) (MergeStackJob, error) {
	job.Code, job.Message, job.RetryAt = "", "", nil

	return m.save(ctx, job)
}

func (m StackMerger) fail(ctx context.Context, job MergeStackJob, code ActionCode, message string) (MergeStackJob, error) {
	at := m.Now().UTC()
	job.Status, job.Code, job.Message, job.RetryAt, job.FinishedAt = MergeStackFailed, code, message, nil, &at

	return m.save(ctx, job)
}

func (m StackMerger) refuseArmed(ctx context.Context, job MergeStackJob, number int) (MergeStackJob, error) {
	at := m.Now().UTC()
	job.Status, job.Code, job.RetryAt, job.FinishedAt = MergeStackRefused, ActionNotMergeable, nil, &at
	job.Message = fmt.Sprintf("#%d has auto-merge on. Turn it off to merge the stack.", number)

	return m.save(ctx, job)
}

// stackCall says which call failed, so the reason a person reads names it.
type stackCall int

const (
	merging stackCall = iota
	retargeting
)

// backOff handles a forge error on member number: a rate limit, the forge's
// own failure, the forge being unreachable or a token that could not be renewed
// waits, anything else ends the job with the reason.
func (m StackMerger) backOff(ctx context.Context, job MergeStackJob, number int, err error, call stackCall) (MergeStackJob, error) {
	refusal := ClassifyActionRefusalFor(PullRequestActionMerge, err, nil)
	now := m.Now()
	switch refusal.Code { //nolint:exhaustive // every other code ends the job
	case ActionRateLimited:
		retry := now.Add(mergeStackRateLimitedRetry)
		if refusal.ResetsAt != nil && refusal.ResetsAt.After(now) {
			retry = *refusal.ResetsAt
		}
		job.RetryAt, job.Code, job.Message = &retry, ActionRateLimited, "Rate limited"

		return m.save(ctx, job)
	case ActionForgeError:
		return m.waitMinute(ctx, job, refusal.Code, refusal.Message)
	}
	if ce, ok := errors.AsType[*ClientError](err); ok && ce.Kind == ForgeErrorUnreachable {
		return m.waitMinute(ctx, job, ActionForgeUnreachable, "The forge can't be reached")
	}
	if ce, ok := errors.AsType[*ClientError](err); ok && ce.TokenNotRenewed {
		return m.waitMinute(ctx, job, refusal.Code, refusal.Message)
	}
	if call == retargeting {
		return m.fail(ctx, job, refusal.Code, fmt.Sprintf("Could not retarget #%d: %s", number, refusal.Message))
	}

	return m.fail(ctx, job, refusal.Code, fmt.Sprintf("#%d: %s", number, refusal.Message))
}

func (m StackMerger) waitMinute(ctx context.Context, job MergeStackJob, code ActionCode, message string) (MergeStackJob, error) {
	retry := m.Now().Add(mergeStackRetry)
	job.RetryAt, job.Code, job.Message = &retry, code, message

	return m.save(ctx, job)
}

func (m StackMerger) save(ctx context.Context, job MergeStackJob) (MergeStackJob, error) {
	job.UpdatedAt = m.Now().UTC()
	found, err := m.Store.SaveMergeStackJob(ctx, job)
	if err != nil {
		return job, fmt.Errorf("merge stack: save job: %w", err)
	}
	if !found {
		return job, ErrMergeStackJobGone
	}

	return job, nil
}
