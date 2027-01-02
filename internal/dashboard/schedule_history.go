package dashboard

import "context"

// ScheduleHistoryRuns is how many runs a workflow's history lists.
const ScheduleHistoryRuns = 30

// ScheduleRunTrigger is what started a run of a scheduled workflow, in the
// word both forges use.
type ScheduleRunTrigger string

// The two ways a listed run can have started.
const (
	TriggerSchedule ScheduleRunTrigger = "schedule"
	TriggerHand     ScheduleRunTrigger = "workflow_dispatch"
)

// HistoryRun is one run in a scheduled workflow's history. Actor and Branch are
// set on a run by hand only: a scheduled run's actor can be whoever last
// changed the default branch or turned the schedule back on.
type HistoryRun struct {
	ScheduleRun
	Trigger ScheduleRunTrigger
	Actor   string
}

// ScheduleHistory is a workflow's newest scheduled runs and runs by hand,
// newest first.
type ScheduleHistory struct {
	// URL lists every run of the workflow on the forge.
	URL  string
	Runs []HistoryRun
	// OlderRunsUnread is true when the forge's runs were read only so far down
	// and older ones remain, so Runs may be missing some.
	OlderRunsUnread bool
}

// ScheduleHistorian is a Source that can read one workflow's run history, on
// demand and never part of a refresh.
type ScheduleHistorian interface {
	WorkflowRunHistory(ctx context.Context, owner, name, file string) (ScheduleHistory, error)
}
