package api

import (
	"context"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// handleApproveRun approves the named run. The route is for a signed-in
// session only: an approval is a person's own decision.
func handleApproveRun(deps Deps) http.HandlerFunc {
	return handleRunWrite(deps, runWrite[dashboard.RunApprover]{
		operation: "approve_run", action: dashboard.PullRequestActionApproveRun,
		unsupported: "doesn't support approving a run", failed: "run approval failed",
		pinned: true,
		call: func(c dashboard.RunApprover, ctx context.Context, owner, name string, req runRequest) error {
			err := c.ApproveRun(ctx, owner, name, dashboard.RunApproval{RunID: req.RunID, Number: req.Number, HeadSHA: req.HeadSHA})
			if err == nil {
				deps.Service.DropApproval(dashboard.Forge(req.Forge), req.FullName, req.RunID)
			}

			return err //nolint:wrapcheck // handleRunWrite reads the forge's own error
		},
	})
}
