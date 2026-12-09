package api

import (
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// refuseIfMerging answers 409 when a merge of the pull request is under way,
// from any path that merges.
func refuseIfMerging(w http.ResponseWriter, deps Deps, t actionTarget) bool {
	if !deps.MergesInFlight.Active(dashboard.Forge(t.req.Forge), t.req.FullName, t.req.Number) {
		return false
	}
	writeQueueRefusal(w, dashboard.ActionNotMergeable, "This pull request is being merged right now. Try again once that finishes.")

	return true
}
