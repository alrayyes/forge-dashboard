package api

import (
	"context"
	"net/http"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// closedIssuesReply matches components.schemas.ClosedIssues.
type closedIssuesReply struct {
	WindowDays int                     `json:"windowDays"`
	Filling    bool                    `json:"filling"`
	Items      []dashboard.ClosedIssue `json:"items"`
}

// handleClosedIssues serves the issues closed in the last 90 days from the
// ledger the polls fill. It reads no forge, so a page that opens costs no
// request. The list is long and changes rarely, so it carries an ETag.
func handleClosedIssues(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		writeJSONWithETag(w, r, resolveClosedIssuesFor(r.Context(), deps), "could not write closed issues")
	}
}

// resolveClosedIssuesFor is the reply handleClosedIssues serves.
func resolveClosedIssuesFor(ctx context.Context, deps Deps) closedIssuesReply {
	reply := closedIssuesReply{
		WindowDays: int(dashboard.ClosedIssueWindow / (24 * time.Hour)),
		Items:      []dashboard.ClosedIssue{},
	}
	if deps.ClosedIssues != nil {
		reply.Filling = deps.ClosedIssues.IsFilling()
		reply.Items = shownClosedIssues(ctx, deps, deps.ClosedIssues.List(time.Now()))
	}

	return reply
}

// shownClosedIssues leaves out what issueViews leaves out of the open ones:
// the issues of repos ignored for issues, and the ones the saved issue settings
// hide. Only the reply is cut, so the ledger still holds them when a setting
// changes back. A store failure degrades to showing more.
func shownClosedIssues(ctx context.Context, deps Deps, items []dashboard.ClosedIssue) []dashboard.ClosedIssue {
	ignored, err := deps.SettingsStore.IgnoredRepos(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load ignored repos for closed issues response", degradedIgnoredRepos, err)
		ignored = nil
	}
	filter := loadIssueFilter(ctx, deps)

	return slices.DeleteFunc(items, func(closed dashboard.ClosedIssue) bool {
		issue := dashboard.Issue{Title: closed.Title}

		return ignored[settings.WebhookDeliveryKey(string(closed.Forge), closed.Repo)].Issues ||
			filter.hides(issue, dashboard.IsHousekeepingIssue(issue))
	})
}
