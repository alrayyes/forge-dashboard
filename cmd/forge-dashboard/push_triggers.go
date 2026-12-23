package main

import (
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
)

// pushTriggers is the part of the dashboard Service the push triggers hang off.
type pushTriggers interface {
	SetBranchStatusRecorder(r dashboard.BranchStatusRecorder)
	SetReviewRequestRecorder(r dashboard.ReviewRequestRecorder)
	SetSecurityAlertRecorder(r dashboard.SecurityAlertRecorder)
}

// wirePushTriggers makes board tell the push service about what needs the
// owner (#8043): a default branch's status, a review request, a security alert.
func wirePushTriggers(board pushTriggers, events branchStatusEvents, pushService *push.Service) {
	board.SetBranchStatusRecorder(newBranchStatusNotify(events, pushService))
	board.SetReviewRequestRecorder(newReviewRequestNotify(pushService))
	board.SetSecurityAlertRecorder(newSecurityAlertNotify(pushService))
}
