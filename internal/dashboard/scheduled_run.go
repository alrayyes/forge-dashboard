package dashboard

import (
	"context"
	"path"
	"strings"
	"time"
)

// ScheduledRun is one finished run a schedule started. No pull request or
// commit status speaks for such a run, so it is kept by workflow.
type ScheduledRun struct {
	Forge Forge
	Repo  string
	// Workflow is the workflow's file name.
	Workflow string
	// RunID orders the runs of a workflow: a later run has a higher one.
	RunID  int64
	Failed bool
	URL    string
	Commit string
	// FinishedAt is zero when the forge didn't say.
	FinishedAt time.Time
	// FailingSince is when the streak of failures this run is in began: the
	// finish of the first one since a run passed. The store dates it.
	FailingSince time.Time
}

// HideID names the run's streak of failures: what a hide of it is keyed to.
func (r ScheduledRun) HideID() string {
	return r.Workflow + "@" + r.FailingSince.UTC().Format(time.RFC3339)
}

// ScheduledFailure is a scheduled workflow whose newest finished run failed.
// Matches components.schemas.ScheduledFailure.
type ScheduledFailure struct {
	Workflow string `json:"workflow"`
	// Name is the workflow's name, its file name while that isn't known.
	Name       string     `json:"name"`
	URL        string     `json:"url"`
	Commit     string     `json:"commit"`
	FinishedAt *time.Time `json:"finishedAt"`
	// LastRunByHand is the run by hand on the default branch since the
	// failure, nil when there is none.
	LastRunByHand *ScheduledLastRun `json:"lastRunByHand"`
	// HideID names the streak of failures, so a hide of it holds over later
	// failed runs and ends with the first that passes.
	Hiding
	// Rerun is whether the run can be rerun from here, and why not.
	Rerun *ScheduledRerun `json:"rerun,omitempty"`
}

// ScheduledRunRecorder keeps the newest finished scheduled run of each
// workflow. It may be handed the runs since the last pass, oldest first.
type ScheduledRunRecorder interface {
	RecordScheduledRun(ctx context.Context, run ScheduledRun) error
}

// ScheduledWorkflow is the file name of a workflow, from a path or a name that
// may carry the ref it was read at. Empty when there is none.
func ScheduledWorkflow(workflow string) string {
	file, _, _ := strings.Cut(workflow, "@")
	if file == "" || strings.HasSuffix(file, "/") {
		return ""
	}

	return path.Base(file)
}

// ScheduledOutcome says how a finished scheduled run ended. A run that was
// cancelled or skipped says nothing about its workflow, so it is not known.
func ScheduledOutcome(conclusion CheckConclusion) (failed, known bool) {
	switch conclusion {
	case CheckConclusionSuccess:
		return false, true
	case CheckConclusionFailure, CheckConclusionTimedOut, "startup_failure":
		return true, true
	default:
		return false, false
	}
}
