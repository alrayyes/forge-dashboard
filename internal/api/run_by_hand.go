package api

import (
	"context"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// Why a workflow can't be run by hand.
const (
	runByHandDisabled   = "workflow_disabled"
	runByHandPermission = "permission"
)

// runByHand says whether a row can offer to run its workflow.
type runByHand = dashboard.RunByHand

// addRunByHand fills what a missed row, or one with no runs yet, needs to offer
// a run by hand, and gives a failed one the run by hand made since. sources
// keeps each forge's source over a reply.
func addRunByHand(ctx context.Context, deps Deps, sources map[dashboard.Forge]dashboard.Source, stored dashboard.StoredSchedule, row *scheduledWorkflow, askForge bool) {
	if row.Missed == nil && row.LastRunStatus != lastRunNone {
		row.LastRunByHand = stored.HandRunAfter(stored.FailedSince())

		return
	}
	switch {
	case turnedOff(stored.State):
		row.RunByHand = &runByHand{Code: runByHandDisabled, Reason: "This workflow is turned off on the forge. Turn it on there to run it."}
	case !stored.Dispatchable:
		none := dashboard.RunByHandOf(false)
		row.RunByHand = &none
	case !askForge:
		// Unknown, as below: the forge refuses what it must.
		row.RunByHand = &runByHand{Available: true}
	default:
		row.RunByHand = runByHandOn(ctx, deps, sources, stored)
	}
	row.LastRunByHand = stored.ShownHandRun()
	// A row that failed before it missed still says of a run by hand since the
	// failure.
	if row.LastRunByHand == nil {
		row.LastRunByHand = stored.HandRunAfter(stored.FailedSince())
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
