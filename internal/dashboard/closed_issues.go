package dashboard

import (
	"context"
	"time"
)

// ClosedIssueWindow is how far back closed issues are kept. Anything that
// closed longer ago is dropped, so the ledger stays bounded.
const ClosedIssueWindow = 90 * 24 * time.Hour

// CloseReason is why an issue was closed. Matches
// components.schemas.ClosedIssue's closeReason.
type CloseReason string

// The reasons an issue can be closed. CloseUnknown is a forge that can't say,
// never a guess: Forgejo has no "not planned" state.
const (
	CloseCompleted  CloseReason = "completed"
	CloseNotPlanned CloseReason = "not_planned"
	CloseUnknown    CloseReason = "unknown"
)

// ClosedIssue is one issue that closed inside ClosedIssueWindow. It keeps the
// issue's own CreatedAt and ClosedAt so a reader can compute the time to close,
// or count closes per day, without another read. Matches
// components.schemas.ClosedIssue.
type ClosedIssue struct {
	Forge           Forge       `json:"forge"`
	Repo            string      `json:"repo"`
	Number          int         `json:"number"`
	Title           string      `json:"title"`
	URL             string      `json:"url"`
	Author          string      `json:"author"`
	AuthorAvatarURL string      `json:"authorAvatarUrl"`
	Labels          []Label     `json:"labels"`
	CreatedAt       time.Time   `json:"createdAt"`
	ClosedAt        time.Time   `json:"closedAt"`
	CloseReason     CloseReason `json:"closeReason"`
}

// ClosedIssues is the issues that closed in the last ClosedIssueWindow, as the
// forges reported them. A reader asks Since for where to resume, so a poll
// reads only what closed after the last one. The zero value is ready to use.
type ClosedIssues struct {
	closedLedger[ClosedIssue]
}

func (i ClosedIssue) key() closedKey        { return closedKey{i.Forge, i.Repo, i.Number} }
func (i ClosedIssue) closedTime() time.Time { return i.ClosedAt }

// withLabels keeps an issue with no labels as an empty list, so it never reads
// as null.
func (i ClosedIssue) withLabels() ClosedIssue {
	if i.Labels == nil {
		i.Labels = []Label{}
	}

	return i
}

// ApplyDelivery drops the issue a webhook delivery says was deleted or
// transferred away. A nil ledger or change does nothing.
func (c *ClosedIssues) ApplyDelivery(change *RepoChange) {
	if c == nil || change == nil {
		return
	}
	if it := change.Item; it != nil && it.Gone && it.Row == ItemIssueRow {
		c.remove(closedKey{change.Forge, change.Repo, it.Number}, time.Now())
	}
}

// DropReopened drops each held issue that is open now and was updated after
// it closed: the update is the reopening, or later.
func (c *ClosedIssues) DropReopened(open []Issue) {
	for _, o := range open {
		c.dropUpdatedSince(closedKey{o.Forge, o.Repo, o.Number}, o.UpdatedAt)
	}
}

// ClosedIssueOverlap is how far before the last read the next one starts, so
// a clock a little apart from the forge's, or an issue that closed while the
// last read ran, is not missed. An issue read twice is only replaced.
const ClosedIssueOverlap = time.Minute

// ClosedIssueReader is implemented by a Source that can read the issues closed
// since a time, across the named repositories ("owner/name"). The read
// follows every page. Anything changed since the time may come back, closed
// or not, so the reader keeps only the closed ones.
type ClosedIssueReader interface {
	ReadClosedIssues(ctx context.Context, repos []string, since time.Time) ([]ClosedIssue, error)
}

// FillClosedIssues reads one forge's closed issues into l, as fillClosed says.
func FillClosedIssues(ctx context.Context, l *ClosedIssues, r ClosedIssueReader, forge Forge, repos []string, now time.Time) error {
	return fillClosed(ctx, &l.closedLedger, r.ReadClosedIssues, "issues", forge, repos, now)
}
