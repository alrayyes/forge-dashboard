package github

import (
	"context"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// linearHistoryTTL is how long a base branch's linear-history rule is reused.
// A rule webhook drops the answer at once; without one, what a pull request
// says of its merge can lag a rule change by this long. The merge itself
// reads the rule again.
const linearHistoryTTL = time.Hour

// graphqlMergeSettings is the repo's own settings for a merge, asked for by
// every read of a pull request (scalars, so no nodes are added). Each is nil in a reply that
// didn't carry it (a reply without them), which leaves the fact unsaid.
type graphqlMergeSettings struct {
	MergeCommitAllowed  *bool `json:"mergeCommitAllowed"`
	SquashMergeAllowed  *bool `json:"squashMergeAllowed"`
	RebaseMergeAllowed  *bool `json:"rebaseMergeAllowed"`
	DeleteBranchOnMerge *bool `json:"deleteBranchOnMerge"`
}

type graphqlHeadRef struct {
	RefUpdateRule *struct {
		AllowsDeletions bool `json:"allowsDeletions"`
	} `json:"refUpdateRule"`
}

// mergeFacts is what a repo says about merging its pull requests.
type mergeFacts struct {
	settings      graphqlMergeSettings
	defaultBranch string
}

func mergeFactsOf(settings graphqlMergeSettings, defaultBranch *graphqlBranchRef) mergeFacts {
	facts := mergeFacts{settings: settings}
	if defaultBranch != nil {
		facts.defaultBranch = defaultBranch.Name
	}

	return facts
}

// annotateMergeFacts sets MergeMethod and MergeDeletesBranch on one pull
// request, each only where it is known.
func (c *Client) annotateMergeFacts(ctx context.Context, pr *dashboard.PullRequest, owner, name string, repo mergeFacts, node graphqlPullRequest) {
	c.rememberMergeQueue(owner, name, node.BaseRefName, node.IsMergeQueueEnabled)
	pr.MergeQueue = node.IsMergeQueueEnabled
	pr.MergeQueuePlace = queuePlaceOf(node.MergeQueueEntry)
	// A queue merges by its own method, so none is promised.
	if !node.IsMergeQueueEnabled {
		pr.MergeMethod = c.mergeMethodOf(ctx, owner, name, node.BaseRefName, repo.settings)
	}
	pr.MergeDeletesBranch = mergeDeletesBranch(repo, node)
}

// graphqlMergeQueueEntry is a pull request's entry in a merge queue.
type graphqlMergeQueueEntry struct {
	Position int    `json:"position"`
	State    string `json:"state"`
}

func queuePlaceOf(e *graphqlMergeQueueEntry) *dashboard.MergeQueuePlace {
	if e == nil {
		return nil
	}

	return &dashboard.MergeQueuePlace{
		State: dashboard.MergeQueueQueued, Position: e.Position, Unmergeable: e.State == "UNMERGEABLE",
	}
}

// mergeMethodOf is the method MergePullRequest will send, by the same
// precedence.
func (c *Client) mergeMethodOf(ctx context.Context, owner, name, base string, s graphqlMergeSettings) dashboard.MergeMethod {
	if s.MergeCommitAllowed == nil || s.SquashMergeAllowed == nil || s.RebaseMergeAllowed == nil {
		return ""
	}
	merge, squash, rebase := *s.MergeCommitAllowed, *s.SquashMergeAllowed, *s.RebaseMergeAllowed
	if !merge && !squash && !rebase {
		return ""
	}
	var linear bool
	// The rule only counts against a merge commit with another method beside
	// it, so no other repo costs a read.
	if merge && (squash || rebase) {
		required := c.cachedLinearHistory(ctx, owner, name, base)
		if required == nil {
			return ""
		}
		linear = *required
	}

	return dashboard.MergeMethod(pickMergeMethod(merge, squash, rebase, linear))
}

// cachedLinearHistory is readLinearHistory, once per base branch. Nil when a
// read failed that may answer another time and nothing is held.
func (c *Client) cachedLinearHistory(ctx context.Context, owner, name, base string) *bool {
	key := owner + "/" + name + "@" + base
	if cached, ok := c.linearHistory.Cached(key); ok {
		return cached
	}
	required, failed := c.readLinearHistory(ctx, owner, name, base)
	var answer *bool
	if required || !failed {
		answer = &required
	} else if kept, ok := c.linearHistory.Keep(key); ok {
		return kept
	}
	if ctx.Err() != nil {
		return nil
	}
	c.linearHistory.Store(key, answer)

	return answer
}

// mergeDeletesBranch is GitHub's "automatically delete head branches", which
// leaves alone a fork's branch, the default branch and a protected one.
func mergeDeletesBranch(repo mergeFacts, node graphqlPullRequest) *bool {
	if repo.settings.DeleteBranchOnMerge == nil {
		return nil
	}
	protected := node.HeadRef != nil && node.HeadRef.RefUpdateRule != nil && !node.HeadRef.RefUpdateRule.AllowsDeletions

	return new(*repo.settings.DeleteBranchOnMerge && !node.IsCrossRepository && !protected &&
		node.HeadRefName != repo.defaultBranch)
}
