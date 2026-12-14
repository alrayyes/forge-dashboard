package api

import (
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// closedIssuesReply matches components.schemas.ClosedIssues.
type closedIssuesReply struct {
	WindowDays int                     `json:"windowDays"`
	Filling    bool                    `json:"filling"`
	Items      []dashboard.ClosedIssue `json:"items"`
}

// handleClosedIssues serves the issues closed in the last 90 days from the
// ledger the polls fill. It reads no forge, so a page that opens costs no
// request.
func handleClosedIssues(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		reply := closedIssuesReply{
			WindowDays: int(dashboard.ClosedIssueWindow / (24 * time.Hour)),
			Items:      []dashboard.ClosedIssue{},
		}
		if deps.ClosedIssues != nil {
			reply.Filling = deps.ClosedIssues.IsFilling()
			reply.Items = deps.ClosedIssues.List(time.Now())
		}
		writeJSON(w, http.StatusOK, reply)
	}
}
