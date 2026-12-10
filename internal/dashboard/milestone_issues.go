package dashboard

import (
	"context"
	"time"
)

// MaxMilestoneIssues caps one page of a milestone's issues.
const MaxMilestoneIssues = 50

// DefaultMilestoneIssues is the page size when the caller names none.
const DefaultMilestoneIssues = 30

// MilestoneHeader is the milestone a MilestoneIssuesRead is about. Matches
// components.schemas.MilestoneIssues.milestone.
type MilestoneHeader struct {
	Number int            `json:"number"`
	Title  string         `json:"title"`
	State  MilestoneState `json:"state"`
	// DueOn is a calendar date (2006-01-02), nil when there is none.
	DueOn *string `json:"dueOn"`
	URL   string  `json:"url"`
}

// ClosedBy is the pull request that closed an issue.
type ClosedBy struct {
	Repo   string `json:"repo"`
	Number int    `json:"number"`
	URL    string `json:"url"`
}

// MilestoneIssue is one issue of a milestone as a forge read it, open or
// closed. The API adds the pull requests that link to it.
type MilestoneIssue struct {
	Issue
	State    IssueState `json:"state"`
	ClosedAt *time.Time `json:"closedAt"`
	// ClosedBy is nil while the issue is open, and where the forge's issue read
	// doesn't name the pull request that closed it.
	ClosedBy *ClosedBy `json:"closedBy"`
}

// MilestoneIssuesRead is what a forge answers for one page of one milestone's
// issues. It carries forge facts only: the pull requests that link to each
// issue are joined from the snapshot when it is served, so a kept read never
// holds an old CI status.
type MilestoneIssuesRead struct {
	DetailsFreshness
	Repo        string           `json:"repo"`
	Milestone   MilestoneHeader  `json:"milestone"`
	OpenCount   int              `json:"openCount"`
	ClosedCount int              `json:"closedCount"`
	Items       []MilestoneIssue `json:"items"`
	NextCursor  *string          `json:"nextCursor"`
	MoreURL     *string          `json:"moreUrl"`
}

// MilestoneIssueReader is implemented by a Source that can read one page of a
// milestone's open and closed issues on demand. cursor is empty for the first
// page and otherwise a NextCursor the same reader gave. Like the other details
// reads it is never part of a refresh: the dialog is its only caller.
type MilestoneIssueReader interface {
	GetMilestoneIssues(ctx context.Context, owner, name string, number int, cursor string, limit int) (MilestoneIssuesRead, error)
}
