package dashboard

import (
	"context"
	"sync"
	"time"
)

// ScheduledMergeGrace is how long a forge gets to run a scheduled merge once
// nothing is left to wait for, before the pull request counts as overdue.
const ScheduledMergeGrace = 5 * time.Minute

// ScheduledMergeOutcome is what the dashboard saw happen to a merge the forge
// holds. It is the code of a scheduled_merge server event.
type ScheduledMergeOutcome string

// The outcomes. Left is a pull request no longer listed as open, when nothing
// said whether it merged.
const (
	ScheduledMergeSeen      ScheduledMergeOutcome = "scheduled"
	ScheduledMergePushed    ScheduledMergeOutcome = "pushed"
	ScheduledMergeNotMerged ScheduledMergeOutcome = "not_merged"
	ScheduledMergeCancelled ScheduledMergeOutcome = "cancelled"
	ScheduledMergeMerged    ScheduledMergeOutcome = "merged"
	ScheduledMergeLeft      ScheduledMergeOutcome = "left"
)

// ScheduledMergeEvent is one change to a merge the forge holds.
type ScheduledMergeEvent struct {
	At          time.Time
	Outcome     ScheduledMergeOutcome
	Forge       Forge
	Repo        string
	Number      int
	HeadSHA     string
	MergeStatus MergeStatus
	CI          CIStatus
}

// ScheduledMergeRecorder keeps what the watch saw.
type ScheduledMergeRecorder interface {
	RecordScheduledMerge(ctx context.Context, e ScheduledMergeEvent)
}

// ScheduledMergeWatch follows the merges forges hold, across published
// snapshots: it says which are overdue and records each change once. It reads
// nothing from a forge.
type ScheduledMergeWatch struct {
	now   func() time.Time
	after AfterFunc

	mu       sync.Mutex
	recorder ScheduledMergeRecorder
	entries  map[string]*scheduledEntry
	lastAt   time.Time
}

type scheduledEntry struct {
	last ScheduledMergeEvent
	// readySince is zero while the forge has something left to wait for.
	readySince time.Time
	warned     bool
	stop       func() bool
}

// NewScheduledMergeWatch returns a watch on the given clock and timer.
func NewScheduledMergeWatch(now func() time.Time, after AfterFunc) *ScheduledMergeWatch {
	return &ScheduledMergeWatch{now: now, after: after, entries: map[string]*scheduledEntry{}}
}

// SetRecorder makes the watch hand r each change.
func (w *ScheduledMergeWatch) SetRecorder(r ScheduledMergeRecorder) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.recorder = r
}

// WithScheduledMergeWatch shares a watch between Aggregators, so replacing one
// doesn't start its waits again.
func WithScheduledMergeWatch(w *ScheduledMergeWatch) AggregatorOption {
	return func(a *Aggregator) { a.scheduled = w }
}

// readyForTheForge is true when a merge the forge holds has nothing left to
// wait for that the dashboard can see: checks passed, and no reason the
// pull request's auto-merge status already names.
func readyForTheForge(pr PullRequest) bool {
	return pr.CI == CISuccess && !pr.Draft && !pr.Empty && pr.StackedOn == nil &&
		pr.MergeStatus != MergeConflicting && !heldForBranchUpdate(pr)
}

func heldByForge(pr PullRequest) bool {
	return pr.AutoMergeEnabled != nil && *pr.AutoMergeEnabled && pr.AutoMergeHeldBy == AutoMergeHeldByForge
}

// observe takes in a published snapshot. republish is called once a wait ends,
// so subscribers hear of it without a refresh.
func (w *ScheduledMergeWatch) observe(snap Snapshot, republish func()) {
	w.mu.Lock()
	defer w.mu.Unlock()

	// Two publishes can arrive out of order.
	if !snap.GeneratedAt.IsZero() {
		if snap.GeneratedAt.Before(w.lastAt) {
			return
		}
		w.lastAt = snap.GeneratedAt
	}

	now := w.now()
	seen := make(map[string]bool, len(snap.PullRequests))
	for _, pr := range snap.PullRequests {
		key := settledKey(pr.Forge, pr.Repo, pr.Number)
		seen[key] = true
		w.observeOne(key, pr, now, republish)
	}

	reachable := reachableForges(snap.Forges)
	for key, e := range w.entries {
		if !seen[key] && reachable[e.last.Forge] {
			w.end(key, e, ScheduledMergeLeft, now)
		}
	}
}

func (w *ScheduledMergeWatch) observeOne(key string, pr PullRequest, now time.Time, republish func()) {
	e := w.entries[key]
	if !heldByForge(pr) {
		// Nil is a schedule that wasn't read, not one that is gone.
		switch {
		case e == nil:
		case pr.AutoMergeEnabled != nil:
			w.end(key, e, ScheduledMergeCancelled, now)
		case !readyForTheForge(pr):
			// A draft's schedule isn't read, and it starts the wait again.
			e.reset()
		}

		return
	}

	current := ScheduledMergeEvent{
		Forge: pr.Forge, Repo: pr.Repo, Number: pr.Number,
		HeadSHA: pr.HeadSHA, MergeStatus: pr.MergeStatus, CI: pr.CI,
	}
	switch {
	case e == nil:
		e = &scheduledEntry{last: current}
		w.entries[key] = e
		w.record(current, ScheduledMergeSeen, now)
	case current.HeadSHA != "" && current.HeadSHA != e.last.HeadSHA:
		e.reset()
		e.warned = false
		e.last = current
		w.record(current, ScheduledMergePushed, now)
	default:
		current.HeadSHA = e.last.HeadSHA
		e.last = current
	}

	if !readyForTheForge(pr) {
		e.reset()

		return
	}
	if e.readySince.IsZero() {
		e.readySince = now
	}
	left := ScheduledMergeGrace - now.Sub(e.readySince)
	switch {
	case left > 0 && e.stop == nil:
		e.stop = w.after(left, func() {
			w.mu.Lock()
			e.stop = nil
			w.mu.Unlock()
			republish()
		})
	case left <= 0 && !e.warned:
		e.warned = true
		w.record(e.last, ScheduledMergeNotMerged, now)
	}
}

func (e *scheduledEntry) reset() {
	e.readySince = time.Time{}
	if e.stop != nil {
		e.stop()
		e.stop = nil
	}
}

// removed takes in a pull request the dashboard was told is over.
func (w *ScheduledMergeWatch) removed(forge Forge, repo string, number int, merged bool) {
	w.mu.Lock()
	defer w.mu.Unlock()

	key := settledKey(forge, repo, number)
	e := w.entries[key]
	if e == nil {
		return
	}
	outcome := ScheduledMergeLeft
	if merged {
		outcome = ScheduledMergeMerged
	}
	w.end(key, e, outcome, w.now())
}

func (w *ScheduledMergeWatch) end(key string, e *scheduledEntry, outcome ScheduledMergeOutcome, now time.Time) {
	e.reset()
	delete(w.entries, key)
	w.record(e.last, outcome, now)
}

func (w *ScheduledMergeWatch) record(e ScheduledMergeEvent, outcome ScheduledMergeOutcome, now time.Time) {
	if w.recorder == nil {
		return
	}
	e.At, e.Outcome = now, outcome
	w.recorder.RecordScheduledMerge(context.Background(), e)
}

// overdue is the pull requests whose forge has had its time and not merged,
// keyed like AutoMergeReport.Failures.
func (w *ScheduledMergeWatch) overdue() map[string]bool {
	w.mu.Lock()
	defer w.mu.Unlock()

	now := w.now()
	out := map[string]bool{}
	for key, e := range w.entries {
		if !e.readySince.IsZero() && now.Sub(e.readySince) >= ScheduledMergeGrace {
			out[key] = true
		}
	}

	return out
}
