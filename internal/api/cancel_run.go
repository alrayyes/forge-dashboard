package api

import (
	"context"
	"net/http"
	"slices"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// trackedRepository reports whether the dashboard follows fullName on forge: a
// repository it lists, one with a pull request on the board, or one whose
// default branch the Main branches page shows. A run id alone doesn't say
// which repository it belongs to, so this is what keeps the route from
// cancelling runs in a repository the dashboard never shows.
func trackedRepository(ctx context.Context, deps Deps, forge, fullName string) bool {
	warmUpAggregator(ctx, deps)
	deps.Service.WaitFirstRefresh(ctx, deps.firstLoadWait())
	snap := deps.Service.Get()

	if slices.ContainsFunc(snap.Repos, func(r dashboard.Repo) bool {
		return string(r.Forge) == forge && r.FullName == fullName
	}) {
		return true
	}
	if slices.ContainsFunc(snap.PullRequests, func(p dashboard.PullRequest) bool {
		return string(p.Forge) == forge && p.Repo == fullName
	}) {
		return true
	}
	// The settings are read only when the cheaper lists didn't settle it.
	return slices.ContainsFunc(followedRows(ctx, deps, snap), func(b dashboard.MainBranch) bool {
		return string(b.Forge) == forge && b.FullName == fullName
	})
}

// handleCancelRun asks the forge to cancel the named workflow run, the one the
// pipeline checks dialog read off a running check. The run id comes from the
// checks list, and the forge has the final say on a run that has already
// finished.
func handleCancelRun(deps Deps) http.HandlerFunc {
	return handleRunWrite(deps, runWrite[dashboard.RunCanceler]{
		operation: "cancel_run", action: dashboard.PullRequestActionCancelRun,
		unsupported: "doesn't support cancelling a run", failed: "run cancel failed",
		call: func(c dashboard.RunCanceler, ctx context.Context, owner, name string, req runRequest) error {
			return c.CancelRun(ctx, owner, name, req.RunID)
		},
	})
}
