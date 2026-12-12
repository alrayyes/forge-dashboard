package dashboard

import (
	"context"
	"time"
)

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
	Err       error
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
// unknown.
func (a *Aggregator) recordWrite(ctx context.Context, w AutomationWrite) {
	if a.automationWrites == nil || (w.Err != nil && ctx.Err() != nil) {
		return
	}
	w.At = a.now()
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
	f.record(ctx, "merge", owner+"/"+name, number, err)

	return err //nolint:wrapcheck // the job classifies the forge's own error as is
}

func (f recordedStackForge) RetargetPullRequest(ctx context.Context, owner, name string, number int, base string) error {
	err := f.StackMergeForge.RetargetPullRequest(ctx, owner, name, number, base)
	f.record(ctx, "retarget", owner+"/"+name, number, err)

	return err //nolint:wrapcheck // as above
}

func (f recordedStackForge) record(ctx context.Context, operation, repo string, number int, err error) {
	f.agg.recordWrite(ctx, AutomationWrite{By: AutomationMergeStack, Operation: operation, Forge: f.kind, Repo: repo, Number: number, Err: err})
}
