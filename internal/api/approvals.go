package api

import (
	"context"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// applyApprovalDelivery hands on what a delivery says about a run that may need
// approving.
func applyApprovalDelivery(ctx context.Context, recorder dashboard.ApprovalRecorder, signal *dashboard.ApprovalSignal) {
	if recorder == nil || signal == nil {
		return
	}
	recorder.RecordApproval(ctx, *signal)
}

// ApprovalReaderFor is forge's source built from the saved credentials, for the
// reads a notification needs. False when there is none or it can't make them.
func ApprovalReaderFor(ctx context.Context, deps Deps, forge dashboard.Forge) (dashboard.ApprovalReader, bool) {
	source, _, failed := lookupForgeSource(ctx, deps, string(forge))
	if failed != nil {
		return nil, false
	}
	reader, ok := source.(dashboard.ApprovalReader)

	return reader, ok
}
