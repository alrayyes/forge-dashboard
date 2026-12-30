package dashboard

import (
	"context"
	"errors"
	"time"
)

// CronLine is one "schedule" entry of a workflow, as the file writes it.
type CronLine struct {
	Cron string `json:"cron"`
	// Timezone is the entry's "timezone" key, empty when it has none.
	Timezone string `json:"timezone,omitempty"`
}

// WorkflowState says whether a forge will run a workflow at all.
type WorkflowState string

// The states a forge gives a workflow.
const (
	WorkflowActive             WorkflowState = "active"
	WorkflowDisabledInactivity WorkflowState = "disabledInactivity"
	WorkflowDisabledManually   WorkflowState = "disabledManually"
	WorkflowDisabledFork       WorkflowState = "disabledFork"
	// WorkflowStateUnknown is a forge that doesn't say, as Forgejo doesn't.
	WorkflowStateUnknown WorkflowState = "unknown"
)

// WorkflowSchedule is a workflow of a default branch that runs on a schedule.
type WorkflowSchedule struct {
	// File is the workflow's file name.
	File      string
	Name      string
	URL       string
	Schedules []CronLine
	State     WorkflowState
	// Dispatchable says the workflow can also be run by hand.
	Dispatchable bool
}

// ScheduleRunStatus is where a run a schedule started stands.
type ScheduleRunStatus string

// The statuses of a scheduled run.
const (
	ScheduleRunQueued           ScheduleRunStatus = "queued"
	ScheduleRunRunning          ScheduleRunStatus = "running"
	ScheduleRunAwaitingApproval ScheduleRunStatus = "awaitingApproval"
	ScheduleRunSuccess          ScheduleRunStatus = "success"
	ScheduleRunFailure          ScheduleRunStatus = "failure"
	ScheduleRunCancelled        ScheduleRunStatus = "cancelled"
	ScheduleRunSkipped          ScheduleRunStatus = "skipped"
	ScheduleRunOther            ScheduleRunStatus = "other"
)

// ScheduleRun is the newest run a schedule started, finished or not.
type ScheduleRun struct {
	ID     int64
	Status ScheduleRunStatus
	URL    string
	Commit string
	// CreatedAt is when the forge made the run. A rerun moves StartedAt and
	// leaves this.
	CreatedAt time.Time
	// StartedAt and FinishedAt are zero when the forge didn't say, and
	// FinishedAt while the run isn't over.
	StartedAt  time.Time
	FinishedAt time.Time
	// Branch is the branch it ran on, kept for a run by hand only.
	Branch string
}

// ErrScheduledRunOutOfReach is a run list too long to look all the way
// through: whether the workflow has a scheduled run isn't known.
var ErrScheduledRunOutOfReach = errors.New("no scheduled run among the newest runs")

// ScheduleReason says why something about a schedule isn't known.
type ScheduleReason string

const (
	// ScheduleNotReadYet is a repository or a run no read has come to.
	ScheduleNotReadYet ScheduleReason = "notReadYet"
	// ScheduleBudgetSpent is a read held back for the request budget.
	ScheduleBudgetSpent ScheduleReason = "budget"
	// ScheduleReadFailed is a read the forge didn't answer usably.
	ScheduleReadFailed ScheduleReason = "failed"
	// ScheduleRunOutOfReach is ErrScheduledRunOutOfReach.
	ScheduleRunOutOfReach ScheduleReason = "outOfReach"
)

// ScheduleRead is where the reading of one repository's workflows stands.
type ScheduleRead struct {
	Forge Forge
	Repo  string
	// ReadAt is zero until a read has worked.
	ReadAt time.Time
	// Head is the default branch's newest commit when it was read, empty when
	// the Source didn't say.
	Head string
	// Reason is why the newest read didn't happen, empty when it did.
	Reason ScheduleReason
}

// StoredSchedule is a scheduled workflow with what is kept of its last run.
type StoredSchedule struct {
	Forge Forge
	Repo  string
	WorkflowSchedule
	// Since is when the workflow was first seen with these lines, or turned
	// back on.
	Since time.Time
	// LastRun is nil when none is kept: RunReason and RunReadAt say whether
	// there is none.
	LastRun *ScheduleRun
	// RunReadAt is when the run was last read, zero when it never was.
	RunReadAt time.Time
	RunReason ScheduleReason
	// HandRun is the newest run by hand read while the schedule started none or
	// its last run failed, nil when there is none or it was never asked for.
	HandRun *ScheduleRun
	// NewestRunID is the highest run id any read has kept, zero when none has.
	// It outlasts a forge dropping the run from its history.
	NewestRunID int64
	// TurnedOnAt is when a read last found the workflow turned on again, or
	// first found it already on. Zero while neither has happened.
	TurnedOnAt time.Time
	// Delivered is the newest finished scheduled run heard of, which a
	// delivery can bring before a read does. Zero when none is kept.
	DeliveredRunID         int64
	DeliveredRunFinishedAt time.Time
	DeliveredRunFailed     bool
}

// ScheduleStore keeps what a ScheduleLister read.
type ScheduleStore interface {
	ScheduleReads(ctx context.Context) ([]ScheduleRead, error)
	// ScheduleIgnoredRepos are the repositories the list leaves out, keyed
	// forge/owner/name.
	ScheduleIgnoredRepos(ctx context.Context) (map[string]bool, error)
	WorkflowSchedules(ctx context.Context) ([]StoredSchedule, error)
	// SaveWorkflowSchedules replaces a repository's workflows, keeping the run
	// of each that stays.
	SaveWorkflowSchedules(ctx context.Context, forge Forge, repo, head string, workflows []WorkflowSchedule, at time.Time) error
	// FailWorkflowSchedules keeps the repository's rows and marks them, and
	// their runs, as not read for reason.
	FailWorkflowSchedules(ctx context.Context, forge Forge, repo string, reason ScheduleReason) error
	// SaveScheduledLastRun keeps run, nil for a workflow that has none.
	SaveScheduledLastRun(ctx context.Context, forge Forge, repo, file string, run *ScheduleRun, at time.Time) error
	// FailScheduledLastRun keeps the run kept before and marks it.
	FailScheduledLastRun(ctx context.Context, forge Forge, repo, file string, reason ScheduleReason) error
	// SaveScheduledHandRun keeps run, nil for a workflow that has none.
	SaveScheduledHandRun(ctx context.Context, forge Forge, repo, file string, run *ScheduleRun) error
}

// ScheduleLister is a Source that can read a repository's scheduled workflows.
type ScheduleLister interface {
	ReadsSchedules() bool
	// ListWorkflowSchedules reads the default branch's workflows that have a
	// schedule, none for a repository without a workflow directory.
	ListWorkflowSchedules(ctx context.Context, owner, name string) ([]WorkflowSchedule, error)
	// LastScheduledRun is the newest run a schedule started, nil when the
	// forge says there is none.
	LastScheduledRun(ctx context.Context, owner, name, file string) (*ScheduleRun, error)
	// LastHandRun is the newest run started by hand on branch, nil when there
	// is none. One made before since need not be looked for.
	LastHandRun(ctx context.Context, owner, name, file, branch string, since time.Time) (*ScheduleRun, error)
}
