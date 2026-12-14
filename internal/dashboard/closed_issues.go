package dashboard

import (
	"context"
	"fmt"
	"slices"
	"sync"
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

type closedKey struct {
	forge  Forge
	repo   string
	number int
}

// ClosedIssues is the issues that closed in the last ClosedIssueWindow, as the
// forges reported them. A reader asks Since for where to resume, so a poll
// reads only what closed after the last one. The zero value is ready to use.
type ClosedIssues struct {
	mu      sync.Mutex
	items   map[closedKey]ClosedIssue
	cursor  map[Forge]time.Time
	filling map[Forge]bool
}

// Record keeps issues, replacing one already held only when the new close is
// not older. Nothing is dropped here: Prune and List drop what aged out. An
// issue with no labels is kept with an empty list, so it never reads as null.
func (c *ClosedIssues) Record(issues ...ClosedIssue) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.init()
	for _, issue := range issues {
		if issue.Labels == nil {
			issue.Labels = []Label{}
		}
		key := closedKey{issue.Forge, issue.Repo, issue.Number}
		if held, ok := c.items[key]; ok && held.ClosedAt.After(issue.ClosedAt) {
			continue
		}
		c.items[key] = issue
		if issue.ClosedAt.After(c.cursor[issue.Forge]) {
			c.cursor[issue.Forge] = issue.ClosedAt
		}
	}
}

// Filled notes that a forge was read up to at, even if nothing had closed, so
// the next read starts there and not at the window's edge.
func (c *ClosedIssues) Filled(forge Forge, at time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.init()
	delete(c.filling, forge)
	if at.After(c.cursor[forge]) {
		c.cursor[forge] = at
	}
}

// Filling notes that a forge's first read of the window has started, until
// Filled says it finished.
func (c *ClosedIssues) Filling(forge Forge) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.init()
	c.filling[forge] = true
}

// IsFilling reports whether any forge's first read of the window is running.
func (c *ClosedIssues) IsFilling() bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	return len(c.filling) > 0
}

func (c *ClosedIssues) init() {
	if c.items == nil {
		c.items = map[closedKey]ClosedIssue{}
		c.cursor = map[Forge]time.Time{}
		c.filling = map[Forge]bool{}
	}
}

// Reopened drops an issue that is open again. It comes back through Record
// when it closes once more.
func (c *ClosedIssues) Reopened(forge Forge, repo string, number int) {
	c.mu.Lock()
	defer c.mu.Unlock()

	delete(c.items, closedKey{forge, repo, number})
}

// Since is the time to read a forge's closed issues from: the latest close or
// fill it has seen. ok is false when nothing was read for it yet, which asks
// for the whole window. A cursor older than the window is held at the window's
// edge, since nothing before it is kept.
func (c *ClosedIssues) Since(forge Forge, now time.Time) (since time.Time, ok bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	at, ok := c.cursor[forge]
	if !ok {
		return time.Time{}, false
	}

	return later(at, now.Add(-ClosedIssueWindow)), true
}

func later(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}

	return b
}

// Prune drops the issues that closed before the window ending at now, so a
// ledger nobody lists does not grow without bound.
func (c *ClosedIssues) Prune(now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.prune(now)
}

func (c *ClosedIssues) prune(now time.Time) {
	edge := now.Add(-ClosedIssueWindow)
	for key, issue := range c.items {
		if issue.ClosedAt.Before(edge) {
			delete(c.items, key)
		}
	}
}

// List is every issue closed inside the window ending at now, the newest close
// first. Issues that aged out are dropped for good.
func (c *ClosedIssues) List(now time.Time) []ClosedIssue {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.prune(now)
	out := make([]ClosedIssue, 0, len(c.items))
	for _, issue := range c.items {
		out = append(out, issue)
	}
	slices.SortFunc(out, func(a, b ClosedIssue) int { return b.ClosedAt.Compare(a.ClosedAt) })

	return out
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

// FillClosedIssues reads one forge's closed issues into l: the whole window the
// first time, then only what changed since the last read. A failed read leaves
// the cursor where it was, so the next one asks for the same span again.
func FillClosedIssues(ctx context.Context, l *ClosedIssues, r ClosedIssueReader, forge Forge, repos []string, now time.Time) error {
	since := now.Add(-ClosedIssueWindow)
	if at, ok := l.Since(forge, now); ok {
		since = at.Add(-ClosedIssueOverlap)
	} else {
		l.Filling(forge)
	}

	issues, err := r.ReadClosedIssues(ctx, repos, since)
	if err != nil {
		return fmt.Errorf("read closed issues from %s: %w", forge, err)
	}
	l.Record(issues...)
	l.Filled(forge, now)
	l.Prune(now)

	return nil
}
