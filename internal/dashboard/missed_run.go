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
