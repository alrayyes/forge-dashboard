package dashboard

import "time"

// MissedScheduledRun is a scheduled workflow that has stopped starting runs.
// Matches components.schemas.MissedScheduledRun.
type MissedScheduledRun struct {
	// Workflow is the workflow's file name.
	Workflow string `json:"workflow"`
	Name     string `json:"name"`
	// URL is the workflow's page on its forge.
	URL       string        `json:"url"`
	State     WorkflowState `json:"state"`
	LastRunAt *time.Time    `json:"lastRunAt"`
	// LastRunURL is that run's page on its forge, nil when there never was one.
	LastRunURL *string   `json:"lastRunUrl"`
	FirstDueAt time.Time `json:"firstDueAt"`
	DueCount   int       `json:"dueCount"`
	// HideID names the last run that started, so a hide of it holds over later
	// due times and ends with the next run.
	Hiding
	// RunByHand is whether the workflow can be run by hand, and why not.
	RunByHand RunByHand `json:"runByHand"`
	// LastRunByHand is the run by hand since the miss, nil when there is none.
	LastRunByHand *ScheduledLastRun `json:"lastRunByHand"`
}

// ScheduledLastRun matches components.schemas.ScheduleRun.
type ScheduledLastRun struct {
	ID         int64             `json:"id"`
	Status     ScheduleRunStatus `json:"status"`
	URL        string            `json:"url"`
	Commit     string            `json:"commit"`
	StartedAt  *time.Time        `json:"startedAt"`
	FinishedAt *time.Time        `json:"finishedAt"`
	// Branch is set for a run by hand, always one on the default branch.
	Branch string `json:"branch,omitempty"`
}

// ScheduledLastRunOf is run as it is sent.
func ScheduledLastRunOf(run *ScheduleRun) *ScheduledLastRun {
	at := func(t time.Time) *time.Time {
		if t.IsZero() {
			return nil
		}

		return &t
	}

	return &ScheduledLastRun{
		ID: run.ID, Status: run.Status, URL: run.URL, Commit: run.Commit,
		StartedAt: at(run.StartedAt), FinishedAt: at(run.FinishedAt), Branch: run.Branch,
	}
}

// ShownHandRun is the run by hand a missed or never run workflow shows, one
// made since HandRunSince, or nil.
func (s StoredSchedule) ShownHandRun() *ScheduledLastRun {
	since, ok := s.HandRunSince()
	if !ok || s.HandRun == nil || s.HandRun.CreatedAt.Before(since) {
		return nil
	}

	return ScheduledLastRunOf(s.HandRun)
}

// MissDoneByHand says a run by hand on the default branch has passed since the
// miss, so nothing is left to do about it, though the schedule still hasn't
// fired. One kept without a branch may not be of the default branch.
func (s StoredSchedule) MissDoneByHand() bool {
	run := s.ShownHandRun()

	return run != nil && run.Status == ScheduleRunSuccess && run.Branch != ""
}

// RunByHandNoDispatch is a workflow with no workflow_dispatch trigger.
const RunByHandNoDispatch = "no_dispatch"

// RunByHand matches components.schemas.RunByHand.
type RunByHand struct {
	Available bool   `json:"available"`
	Code      string `json:"code,omitempty"`
	Reason    string `json:"reason,omitempty"`
}

// RunByHandOf goes by the workflow file alone, so it reads nothing from a
// forge: a connection without the permission is only found out by asking.
func RunByHandOf(dispatchable bool) RunByHand {
	if !dispatchable {
		return RunByHand{Code: RunByHandNoDispatch, Reason: "This workflow has no workflow_dispatch trigger, so it can't be run by hand."}
	}

	return RunByHand{Available: true}
}
