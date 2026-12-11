package dashboard

import (
	"context"
	"errors"
	"strconv"
	"time"
)

// MaxMilestoneIssues caps one page of a milestone's issues.
const MaxMilestoneIssues = 50

// DefaultMilestoneIssues is the page size when the caller names none.
const DefaultMilestoneIssues = 30

// MilestoneIssueState picks which of a milestone's issues a read lists.
type MilestoneIssueState string

// The states a milestone issues read can be asked for.
const (
	MilestoneIssuesAll    MilestoneIssueState = "all"
	MilestoneIssuesOpen   MilestoneIssueState = "open"
	MilestoneIssuesClosed MilestoneIssueState = "closed"
)

// ParseMilestoneIssueState reads a state, "all" when empty.
func ParseMilestoneIssueState(raw string) (MilestoneIssueState, bool) {
	switch s := MilestoneIssueState(raw); s {
	case "":
		return MilestoneIssuesAll, true
	case MilestoneIssuesAll, MilestoneIssuesOpen, MilestoneIssuesClosed:
		return s, true
	}

	return "", false
}

// ErrInvalidCursor is what a reader returns for a cursor it didn't give.
var ErrInvalidCursor = errors.New("invalid cursor")

// PullRequestFeedKey is the key a pull request is known by to the web: the
// string the dashboard feed's rows are identified by, and the one the
// milestone issues reply keys its pull requests with. The repository keeps the
// case the forge gave it.
func PullRequestFeedKey(forge Forge, repo string, number int) string {
	return string(forge) + ":" + repo + "#" + strconv.Itoa(number)
}

// MilestoneHeader is the milestone a MilestoneIssuesRead is about. Matches
// components.schemas.MilestoneIssues.milestone.
type MilestoneHeader struct {
	Number int            `json:"number"`
	Title  string         `json:"title"`
	State  MilestoneState `json:"state"`
	// DueOn is a calendar date (2006-01-02), nil when there is none.
	DueOn *string `json:"dueOn"`
	URL   string  `json:"url"`
	// Description is the forge's text for the milestone, untrusted, and empty
	// where there is none or the forge wasn't read.
	Description string `json:"description,omitempty"`
	// CreatedAt is nil where the forge wasn't read.
	CreatedAt *time.Time `json:"createdAt,omitempty"`
	// ClosedAt is nil while the milestone is open or the forge wasn't read.
	ClosedAt *time.Time `json:"closedAt,omitempty"`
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
// milestone's open and closed issues on demand. state picks the issues listed; the
// counts cover both whatever it is. cursor is empty for the first page and
// otherwise a NextCursor the same reader gave for the same state, or the reader
// returns ErrInvalidCursor. Like the other details
// reads it is never part of a refresh: the dialog is its only caller.
type MilestoneIssueReader interface {
	GetMilestoneIssues(ctx context.Context, owner, name string, number int, state MilestoneIssueState, cursor string, limit int) (MilestoneIssuesRead, error)
}
