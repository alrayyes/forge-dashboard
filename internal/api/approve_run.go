package api

import (
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// handleApproveRun approves the named run. The route is for a signed-in
// session only: an approval is a person's own decision.
func handleApproveRun(deps Deps) http.HandlerFunc {
	return handleRunWrite(deps, runWrite[dashboard.RunApprover]{
		operation: "approve_run", action: dashboard.PullRequestActionApproveRun,
		unsupported: "doesn't support approving a run", failed: "run approval failed",
		call: dashboard.RunApprover.ApproveRun,
	})
}
