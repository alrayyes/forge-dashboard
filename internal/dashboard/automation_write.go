package dashboard

import (
	"context"
	"errors"
	"sync"
	"time"
)

// automationRepeatWindow is how long a repeat of a write is left out, where
// repeats are noise: a failure tried again on every refresh, and the Renovate
// label added again while the pull request stays behind.
const automationRepeatWindow = time.Hour

// Automation is what made the server write to a forge on its own.
type Automation string

// The things that write without a click.
const (
	AutomationAutoMerge        Automation = "auto_merge"
	AutomationAutoUpdateBranch Automation = "auto_update_branch"
	AutomationQueuedAction     Automation = "queued_action"
	AutomationMergeStack       Automation = "merge_stack"
)

// AutomationWrite is one write the server made to a forge with nobody asking
// at that moment. Operation is the action's own word ("merge"), and Err is nil
// when the forge did it.
type AutomationWrite struct {
	At        time.Time
	By        Automation
	Operation string
	Forge     Forge
	Repo      string
	Number    int
	// Command is which of a bot's commands was sent, empty otherwise.
	Command string
	// Labeled marks a Renovate rebase asked for with the label, which is
	// added again for as long as the pull request stays behind.
	Labeled bool
	Err     error
}

// repeatGuard remembers the noisy writes recorded lately.
type repeatGuard struct {
	mu   sync.Mutex
	seen map[repeatKey]time.Time
}

type repeatKey struct {
	by        Automation
	operation string
	forge     Forge
	repo      string
	number    int
	command   string
	failed    bool
}

// repeats says whether w is noise already recorded within the window, and
// notes it otherwise. Every other write counts: a branch can be updated twice
// in an hour, and both are news.
func (g *repeatGuard) repeats(w AutomationWrite) bool {
	key := repeatKey{by: w.By, operation: w.Operation, forge: w.Forge, repo: w.Repo, number: w.Number, command: w.Command, failed: w.Err != nil}
	g.mu.Lock()
	defer g.mu.Unlock()
	for k, seen := range g.seen {
		if w.At.Sub(seen) >= automationRepeatWindow {
			delete(g.seen, k)
		}
	}
	if !key.failed {
		// A success ends the run of failures, so the next one is news.
		failed := key
		failed.failed = true
		delete(g.seen, failed)
		if !w.Labeled {
			return false
		}
	}
	if _, ok := g.seen[key]; ok {
		return true
	}
	if g.seen == nil {
		g.seen = map[repeatKey]time.Time{}
	}
	g.seen[key] = w.At

	return false
}

// AutomationWriteRecorder is where the aggregator hands each write it made on
// its own. It must not block.
type AutomationWriteRecorder interface {
	RecordAutomationWrite(ctx context.Context, w AutomationWrite)
}

// WithAutomationWriteRecorder makes the aggregator hand r every write it makes
// on its own (#6741). Without it, nothing is recorded.
func WithAutomationWriteRecorder(r AutomationWriteRecorder) AggregatorOption {
	return func(a *Aggregator) { a.automationWrites = r }
}

// recordWrite hands w to the recorder, if there is one. A call cut off, by the
// server stopping or the pass running out of time, is left out: its outcome is
// unknown. So is one that failed before anything was sent to the forge.
func (a *Aggregator) recordWrite(ctx context.Context, w AutomationWrite) {
	if a.automationWrites == nil || (w.Err != nil && (ctx.Err() != nil || !Sent(w.Err))) {
		return
	}
	w.At = a.now()
	if a.automationRepeats.repeats(w) {
		return
	}
	a.automationWrites.RecordAutomationWrite(ctx, w)
}

// recordedStackForge records the writes a merge-stack job makes through forge.
type recordedStackForge struct {
	StackMergeForge
	agg  *Aggregator
	kind Forge
}

func (f recordedStackForge) MergePullRequest(ctx context.Context, owner, name string, number int, head string) error {
	err := f.StackMergeForge.MergePullRequest(ctx, owner, name, number, head)
	if errors.Is(err, ErrMergeQueued) {
		f.record(ctx, "enqueue", owner+"/"+name, number, nil)
	} else {
		f.record(ctx, "merge", owner+"/"+name, number, err)
	}

	return err //nolint:wrapcheck // the job classifies the forge's own error as is
}

func (f recordedStackForge) RetargetPullRequest(ctx context.Context, owner, name string, number int, base string) (bool, error) {
	sent, err := f.StackMergeForge.RetargetPullRequest(ctx, owner, name, number, base)
	// The forge often moves the child itself, and then nothing is written.
	if sent {
		f.record(ctx, "retarget", owner+"/"+name, number, err)
	}

	return sent, err //nolint:wrapcheck // as above
}

func (f recordedStackForge) record(ctx context.Context, operation, repo string, number int, err error) {
	f.agg.recordWrite(ctx, AutomationWrite{By: AutomationMergeStack, Operation: operation, Forge: f.kind, Repo: repo, Number: number, Err: err})
}
