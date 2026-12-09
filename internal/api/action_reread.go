package api

import "github.com/alrayyes/forge-dashboard/internal/dashboard"

// What follows an action whose result only the forge knows. The reads run on
// the app's context: they outlive the request, and carry none of its API stats
// kind, which would let them skip the budget hold.

// rereadPullRequest has the pull request an action was taken on read again.
func rereadPullRequest(deps Deps, t actionTarget) {
	if !deps.Service.Reread(deps.AppContext, dashboard.Forge(t.req.Forge), t.req.FullName, t.req.Number) {
		deps.Service.RefreshDebounced(deps.AppContext)
	}
}

// rereadRunning has what a cancelled run may have been part of read again.
func rereadRunning(deps Deps, forge dashboard.Forge, fullName string, number int) {
	if !deps.Service.RereadRunning(deps.AppContext, forge, fullName, number) {
		deps.Service.RefreshDebounced(deps.AppContext)
	}
}
