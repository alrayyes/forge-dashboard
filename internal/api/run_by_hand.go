package api

import (
	"context"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// Why a workflow can't be run by hand.
const (
	runByHandNoDispatch = "no_dispatch"
	runByHandDisabled   = "workflow_disabled"
	runByHandPermission = "permission"
)

// runByHand says whether a row can offer to run its workflow.
type runByHand struct {
	Available bool   `json:"available"`
	Code      string `json:"code,omitempty"`
	Reason    string `json:"reason,omitempty"`
}

// addRunByHand fills what a missed row, or one with no runs yet, needs to offer
// a run by hand. sources keeps each forge's source over a reply.
func addRunByHand(ctx context.Context, deps Deps, sources map[dashboard.Forge]dashboard.Source, stored dashboard.StoredSchedule, row *scheduledWorkflow) {
	if row.Missed == nil && row.LastRunStatus != lastRunNone {
		return
	}
	switch {
	case turnedOff(stored.State):
		row.RunByHand = &runByHand{Code: runByHandDisabled, Reason: "This workflow is turned off on the forge. Turn it on there to run it."}
	case !stored.Dispatchable:
		row.RunByHand = &runByHand{Code: runByHandNoDispatch, Reason: "This workflow has no workflow_dispatch trigger, so it can't be run by hand."}
	default:
		row.RunByHand = runByHandOn(ctx, deps, sources, stored)
	}
	if since, ok := stored.HandRunSince(); ok && stored.HandRun != nil && !stored.HandRun.CreatedAt.Before(since) {
		row.LastRunByHand = scheduledRunOf(stored.HandRun)
	}
}

func runByHandOn(ctx context.Context, deps Deps, sources map[dashboard.Forge]dashboard.Source, stored dashboard.StoredSchedule) *runByHand {
	src, looked := sources[stored.Forge]
	if !looked {
		// Unknown is left for the forge to refuse.
		src, _, _ = lookupForgeSource(ctx, deps, string(stored.Forge))
		sources[stored.Forge] = src
	}
	owner, name, ok := splitFullName(stored.Repo)
	if src == nil || !ok {
		return &runByHand{Available: true}
	}
	can, reason := runPermission(ctx, deps, src, owner, name)
	if !can {
		return &runByHand{Code: runByHandPermission, Reason: reason}
	}

	return &runByHand{Available: true}
}
