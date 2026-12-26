package api

import (
	"cmp"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// boardAnswer is the board's answer to a cached read that found nothing kept,
// and whether there is one: only a 404 of that kind falls back to the board.
func boardAnswer(r *http.Request, deps Deps, req milestoneIssuesRequest, serr *statusError) (milestoneIssuesResponse, bool) {
	if serr == nil || serr.status != http.StatusNotFound || !cachedOnly(r) {
		return milestoneIssuesResponse{}, false
	}

	return boardMilestoneRead(r, deps, req)
}

// boardMilestoneRead answers a cached read nothing was kept for from the open
// issues the snapshot holds, so the dialog can draw at once while the forge is
// read. It says so: Complete is false and the closed count is nil, since a
// closed issue isn't board data. It answers only the first page of open or all
// issues, and only for a milestone the board holds an open issue of: anything
// else stays the 404 of a read nobody kept.
func boardMilestoneRead(r *http.Request, deps Deps, req milestoneIssuesRequest) (milestoneIssuesResponse, bool) {
	if req.state == dashboard.MilestoneIssuesClosed || req.cursor != "" {
		return milestoneIssuesResponse{}, false
	}
	warmUpAggregator(r.Context(), deps)
	deps.Service.WaitFirstRefresh(r.Context(), deps.firstLoadWait())
	snap := deps.Service.Get()

	var header *dashboard.Milestone
	items := []dashboard.MilestoneIssue{}
	for _, issue := range snap.Issues {
		if string(issue.Forge) != req.forge || !strings.EqualFold(issue.Repo, req.fullName) ||
			issue.Milestone == nil || issue.Milestone.Number != req.number {
			continue
		}
		header = issue.Milestone
		items = append(items, dashboard.MilestoneIssue{Issue: issue, State: dashboard.IssueStateOpen})
	}
	if header == nil {
		return milestoneIssuesResponse{}, false
	}
	slices.SortFunc(items, func(a, b dashboard.MilestoneIssue) int { return cmp.Compare(b.Number, a.Number) })
	if len(items) > req.limit {
		items = items[:req.limit]
	}

	read := dashboard.MilestoneIssuesRead{
		ReadAt: snap.GeneratedAt.UTC().Format(time.RFC3339),
		Repo:   req.fullName,
		Milestone: dashboard.MilestoneHeader{
			Number: header.Number, Title: header.Title, State: header.State, DueOn: header.DueOn, URL: header.URL,
		},
		OpenCount: header.OpenCount,
		Items:     items,
	}
	resp := joinMilestoneIssues(r.Context(), deps, req.state, read)
	resp.ClosedCount, resp.Complete = nil, false

	return resp, true
}
