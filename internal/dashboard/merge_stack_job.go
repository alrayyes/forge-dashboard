package dashboard

import (
	"errors"
	"slices"
	"time"
)

// MergeStackStatus is where a merge-stack job stands.
type MergeStackStatus string

// The statuses of a job. Queued and Running are live; the other three are
// final. Done merged every member. Refused never touched the stack further:
// the stack isn't one the job merges (a child has auto-merge armed). Failed
// stopped at a member for a reason a person has to act on: red checks, a
// conflict, a refusal from the forge.
const (
	MergeStackQueued  MergeStackStatus = "queued"
	MergeStackRunning MergeStackStatus = "running"
	MergeStackDone    MergeStackStatus = "done"
	MergeStackRefused MergeStackStatus = "refused"
	MergeStackFailed  MergeStackStatus = "failed"
)

// Final reports whether the job has stopped for good.
func (s MergeStackStatus) Final() bool {
	return s == MergeStackDone || s == MergeStackRefused || s == MergeStackFailed
}

// MergeStackPhase is what a running job does at its current step. A step is one
// member. The phase is saved before the job acts on it, so a restart repeats
// the phase it was in; each phase checks the forge first or is idempotent, so
// repeating one never merges twice.
type MergeStackPhase string

// The phases. Merging waits for the member to be mergeable and merges it.
// Retargeting is after the member merged: the next member is pointed at the
// base branch, whether or not the forge already did it.
const (
	MergeStackMerging     MergeStackPhase = "merging"
	MergeStackRetargeting MergeStackPhase = "retargeting"
)

// MergeStackJob merges the members of one stack, bottom first, one at a time.
// The server owns it and a store keeps it, so a restart resumes it. At most one
// live job exists for a stack: no member of one is in another live job.
type MergeStackJob struct {
	ID    string
	Forge Forge
	Repo  string
	// Base is the branch the bottom member targets, and the branch every
	// child is retargeted to once its parent merges.
	Base string
	// Members are the pull request numbers, bottom first. Fixed at the start.
	Members []int
	// Step is the index in Members of the member the job is at: those below it
	// merged.
	Step   int
	Phase  MergeStackPhase
	Status MergeStackStatus
	// Code and Message say why the job is final or waiting. Both are empty
	// while it makes progress. Code is from the ActionCode set.
	Code    ActionCode
	Message string
	// RetryAt, when set, is when a job that backs off (rate limit, forge
	// down) next asks the forge. Until then it spends no request.
	RetryAt   *time.Time
	CreatedAt time.Time
	UpdatedAt time.Time
	// FinishedAt is set once the status is final.
	FinishedAt *time.Time
}

// ErrMergeStackJobActive is returned when a member of a new job is already in a
// live one.
var ErrMergeStackJobActive = errors.New("a merge-stack job is already running for this stack")

// ErrMergeStackJobGone is returned when a job to save is no longer stored, or
// has already finished.
var ErrMergeStackJobGone = errors.New("the merge-stack job no longer exists")

// ErrMergeStackTooSmall is returned for a job of fewer than two members.
var ErrMergeStackTooSmall = errors.New("a stack to merge has at least two pull requests")

// NewMergeStackJob is a queued job for members, bottom first. A stack has at
// least two.
func NewMergeStackJob(forge Forge, repo, base string, members []int, now time.Time) (MergeStackJob, error) {
	if len(members) < 2 {
		return MergeStackJob{}, ErrMergeStackTooSmall
	}

	return MergeStackJob{
		Forge: forge, Repo: repo, Base: base, Members: slices.Clone(members),
		Status: MergeStackQueued, CreatedAt: now.UTC(), UpdatedAt: now.UTC(),
	}, nil
}

// Merged is how many members the job has merged: those below Step, and the one
// at Step once its child is being retargeted.
func (j MergeStackJob) Merged() int {
	// A done job has Step past the last member, or at it when that member is
	// only in the merge queue.
	if j.Phase == MergeStackRetargeting {
		// The member at Step merged; its child is being pointed at the base.
		return j.Step + 1
	}

	return j.Step
}

// Equal reports whether two jobs hold the same facts.
func (j MergeStackJob) Equal(o MergeStackJob) bool {
	return sameStackTime(j.RetryAt, o.RetryAt) && sameStackTime(j.FinishedAt, o.FinishedAt) &&
		j.ID == o.ID && j.Forge == o.Forge && j.Repo == o.Repo && j.Base == o.Base &&
		slices.Equal(j.Members, o.Members) && j.Step == o.Step && j.Phase == o.Phase &&
		j.Status == o.Status && j.Code == o.Code && j.Message == o.Message &&
		j.CreatedAt.Equal(o.CreatedAt) && j.UpdatedAt.Equal(o.UpdatedAt)
}

func sameStackTime(a, b *time.Time) bool {
	if a == nil || b == nil {
		return a == b
	}

	return a.Equal(*b)
}
