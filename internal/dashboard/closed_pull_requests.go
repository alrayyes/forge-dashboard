package dashboard

import (
	"context"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/memstats"
)

// ClosedPullRequest is one pull request that was merged or closed inside
// ClosedIssueWindow. Matches components.schemas.ClosedPullRequest.
type ClosedPullRequest struct {
	Forge           Forge     `json:"forge"`
	Repo            string    `json:"repo"`
	Number          int       `json:"number"`
	Title           string    `json:"title"`
	URL             string    `json:"url"`
	Author          string    `json:"author"`
	AuthorAvatarURL string    `json:"authorAvatarUrl"`
	Labels          []Label   `json:"labels"`
	CreatedAt       time.Time `json:"createdAt"`
	ClosedAt        time.Time `json:"closedAt"`
	// MergedAt is nil for one closed without merging.
	MergedAt *time.Time `json:"mergedAt"`
}

func (p ClosedPullRequest) key() closedKey        { return closedKey{p.Forge, p.Repo, p.Number} }
func (p ClosedPullRequest) closedTime() time.Time { return p.ClosedAt }

func (p ClosedPullRequest) withLabels() ClosedPullRequest {
	if p.Labels == nil {
		p.Labels = []Label{}
	}

	return p
}

// ClosedPullRequests is the pull requests merged or closed in the last
// ClosedIssueWindow. The zero value is ready to use.
type ClosedPullRequests struct {
	closedLedger[ClosedPullRequest]
}

// ApplyDelivery takes what a webhook delivery says: a pull request that closed
// is kept, and a reopened one is dropped. It never moves where the next read
// starts, so a close missed while polls failed is still asked for. A nil ledger
// or change does nothing.
func (c *ClosedPullRequests) ApplyDelivery(change *RepoChange) {
	if c == nil || change == nil {
		return
	}
	if pr := change.ClosedPullRequest; pr != nil {
		c.mu.Lock()
		c.init()
		c.keep(*pr)
		c.mu.Unlock()
	}
	for _, f := range change.Facts {
		if f.Kind == FactPullRequestReopened {
			c.Reopened(f.Forge, f.Repo, f.Number)
		}
	}
}

// DropReopened drops each held pull request that is open now and was updated
// after it closed.
func (c *ClosedPullRequests) DropReopened(open []PullRequest) {
	for _, o := range open {
		c.dropUpdatedSince(closedKey{o.Forge, o.Repo, o.Number}, o.UpdatedAt)
	}
}

// MemoryOwners reports the ledger for the memory stats. A nil ledger reports
// nothing.
func (c *ClosedPullRequests) MemoryOwners() []memstats.Owner {
	if c == nil {
		return []memstats.Owner{}
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	o := memstats.Owner{Name: "closed_pull_requests", Entries: len(c.items), Approximate: true}
	for _, it := range c.items {
		o.Bytes += closedIssueBytes + int64(len(it.Repo)+len(it.Title)+len(it.URL)+len(it.Author)+len(it.AuthorAvatarURL)) +
			int64(len(it.Labels))*labelBytes
	}

	return []memstats.Owner{o}
}

// ClosedPullRequestReader is implemented by a Source that can read the pull
// requests closed since a time, across the named repositories ("owner/name"),
// following every page.
type ClosedPullRequestReader interface {
	ReadClosedPullRequests(ctx context.Context, repos []string, since time.Time) ([]ClosedPullRequest, error)
}

// FillClosedPullRequests reads one forge's closed pull requests into l, as
// fillClosed says.
func FillClosedPullRequests(ctx context.Context, l *ClosedPullRequests, r ClosedPullRequestReader, forge Forge, repos []string, now time.Time) error {
	return fillClosed(ctx, &l.closedLedger, r.ReadClosedPullRequests, "pull requests", forge, repos, now)
}

// PollClosedPullRequests reads, for each source that can say what closed, the
// pull requests closed since the last read of its forge, as pollClosed says.
func (a *Aggregator) PollClosedPullRequests(ctx context.Context, ledger *ClosedPullRequests) bool {
	settled := a.pollClosed("pull requests", func(src Source, forge Forge, names []string) (bool, error) {
		reader, ok := src.(ClosedPullRequestReader)
		if !ok || !readsClosedPullRequests(src) {
			return false, nil
		}
		if len(names) == 0 {
			return true, errNoRepositoryYet
		}

		return true, FillClosedPullRequests(ctx, ledger, reader, forge, names, a.now())
	})
	ledger.DropReopened(a.Get().PullRequests)

	return settled
}

// RunClosedPullRequests runs PollClosedPullRequests as runClosedPolls says.
func (a *Aggregator) RunClosedPullRequests(ctx context.Context, ledger *ClosedPullRequests, interval time.Duration) {
	a.runClosedPolls(ctx, interval, func() bool { return a.PollClosedPullRequests(ctx, ledger) })
}

// readsClosedPullRequests is false for a source that has the method but whose
// client lacks the capability.
func readsClosedPullRequests(src Source) bool {
	s, ok := src.(interface{ ReadsClosedPullRequests() bool })

	return !ok || s.ReadsClosedPullRequests()
}
