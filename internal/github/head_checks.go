package github

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// The pull request query asks for counts only, as 100 checks of each of 50
// pull requests in 50 repositories would pass GitHub's limit on nodes. Counts
// can't say which cancelled run a later run replaced (#5116), or which commit
// status says what a check run already says (#5167), so a head whose counts
// leave either open has its checks read by commit id: once, for both answers.

// headChecksQuery reads the checks of the given commits.
const headChecksQuery = `query($ids: [ID!]!) {
  rateLimit { cost }
  nodes(ids: $ids) {
    ... on Commit {
      id
      statusCheckRollup {
        contexts(first: 100) {
          checkRunCountsByState { state count }
          statusContextCountsByState { state count }
          nodes {
            __typename
            ... on CheckRun {
              name
              status
              conclusion
              checkSuite {
                workflowRun {
                  databaseId
                  runAttempt
                  runNumber
                  event
                  workflow { databaseId name }
                }
              }
            }
            ... on StatusContext { context state }
          }
        }
      }
    }
  }
}`

// headChunkSize is how many commits one headChecksQuery asks about. GitHub
// answered 25 heads of about 38 checks in under 4 seconds and 50 in 7 to 8,
// close to its time limit; 100 always came back 502 or 504.
const headChunkSize = 25

// headChecksMax bounds the cache. Reaching it empties it, which costs one
// more read per head that still needs one.
const headChecksMax = 2000

// HeadChecksCache remembers what a read of a head commit's checks found, for
// as long as the commit's check run and status counts stay the same. Only a
// read that saw those counts itself is kept.
type HeadChecksCache struct {
	mu      sync.Mutex
	entries map[string]headEntry
}

type headEntry struct {
	counts headCounts
	answer headAnswer
}

// headCounts spells out a head's check run and status counts.
type headCounts struct{ runs, statuses string }

// headAnswer is what a head's checks say that its counts can't.
type headAnswer struct {
	// replaced is how many cancelled runs a later run replaced.
	replaced int
	// duplicates is how many statuses of each state repeat a check run. It is
	// shared by every reader of the entry, so nothing may change it.
	duplicates map[string]int
}

// NewHeadChecksCache returns an empty cache.
func NewHeadChecksCache() *HeadChecksCache {
	return &HeadChecksCache{entries: map[string]headEntry{}}
}

func (c *HeadChecksCache) get(id string, counts headCounts) (headAnswer, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[id]

	return e.answer, ok && e.counts == counts
}

// replaced is how many cancelled runs a later run replaced, as last kept for
// these check run counts. A status says nothing about that, so the status
// counts may have moved since.
func (c *HeadChecksCache) replaced(id, runs string) (int, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[id]

	return e.answer.replaced, ok && e.counts.runs == runs
}

func (c *HeadChecksCache) put(id string, counts headCounts, answer headAnswer) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.entries) >= headChecksMax {
		clear(c.entries)
	}
	c.entries[id] = headEntry{counts: counts, answer: answer}
}

// ShareHeadChecksCache makes this Client use cache. A source builder makes a
// fresh Client per settings load, so a head is read once across them.
func (c *Client) ShareHeadChecksCache(cache *HeadChecksCache) { c.headChecks = cache }

// openHead is a pull request head whose counts leave a question its checks
// answer.
type openHead struct {
	id     string
	counts headCounts
	rollup *statusCheckRollup
	// replaceable says a cancelled run of it may have been replaced.
	replaceable bool
}

// openHeadOf reports the head of p, when it needs its checks read.
func openHeadOf(p graphqlPullRequest) (openHead, bool) {
	if len(p.Commits.Nodes) == 0 || rollupIsOfAnotherCommit(p.Commits.Nodes, p.HeadRefOid) {
		return openHead{}, false
	}
	commit := p.Commits.Nodes[0].Commit
	r := commit.StatusCheckRollup
	if commit.ID == "" || r == nil || r.Contexts == nil {
		return openHead{}, false
	}
	replaceable := r.mayHoldReplacedRun()
	if !replaceable && !r.mayHoldRepeatedStatus() {
		return openHead{}, false
	}

	return openHead{id: commit.ID, counts: r.countsKey(), rollup: r, replaceable: replaceable}, true
}

// countsKey spells out the check run and status counts, in a fixed order.
func (r *statusCheckRollup) countsKey() headCounts {
	spelled := func(counts []stateCount) string {
		out := slices.Clone(counts)
		slices.SortFunc(out, func(a, b stateCount) int { return cmp.Compare(a.State, b.State) })

		return fmt.Sprint(out)
	}

	return headCounts{
		runs:     spelled(r.Contexts.CheckRunCountsByState),
		statuses: spelled(r.Contexts.StatusContextCountsByState),
	}
}

// applyReplaced takes the replaced runs off the head's rollup.
func (h openHead) applyReplaced(n int) {
	if h.replaceable {
		h.rollup.dropCancelled(n)
	}
}

// apply puts what the head's checks said on its rollup.
func (h openHead) apply(answer headAnswer) {
	h.rollup.duplicates = answer.duplicates
	h.applyReplaced(answer.replaced)
}

// settleHeadChecks takes the cancelled runs a later run replaced out of each
// pull request's head rollup, and notes on it the statuses that repeat a check
// run, before anything reads its counts. Only a head that may hold either is
// looked up, up to headChunkSize commits to a query, and only again once its
// counts change. A failed read leaves the rollup as GitHub gave it, less the
// runs already known to be replaced while the check run counts stand.
func (c *Client) settleHeadChecks(ctx context.Context, prs []graphqlPullRequest) {
	var unread []openHead
	var ids []string
	for _, p := range prs {
		head, ok := openHeadOf(p)
		if !ok {
			continue
		}
		if answer, ok := c.headChecks.get(head.id, head.counts); ok {
			head.apply(answer)

			continue
		}
		unread = append(unread, head)
		if !slices.Contains(ids, head.id) {
			ids = append(ids, head.id)
		}
	}
	if len(ids) == 0 {
		return
	}

	read := c.readHeadChecks(ctx, ids)
	for _, head := range unread {
		r, ok := read[head.id]
		c.settleHead(head, r, ok)
	}
}

// settleHead puts a read on its head, and keeps the answer where it can.
func (c *Client) settleHead(head openHead, r headRead, ok bool) {
	if !ok {
		if n, known := c.headChecks.replaced(head.id, head.counts.runs); known {
			head.applyReplaced(n)
		}

		return
	}
	// The checks are read after the counts. Where they have moved on, as when
	// a rerun starts in between, the answer isn't one of these counts, so it
	// isn't kept under them.
	if r.counts == head.counts {
		c.headChecks.put(head.id, head.counts, r.answer)
	}
	head.apply(r.answer)
}

// headRead is what a read of a head commit found, and the counts it saw.
type headRead struct {
	counts headCounts
	answer headAnswer
}

// toldToStop reports whether GitHub is limiting the caller, or failed and asked
// to be left alone for a while.
func toldToStop(err error) bool {
	apiErr, ok := errors.AsType[*apiError](err)

	return ok && (apiErr.kind == dashboard.ForgeErrorRateLimited || apiErr.askedToWait)
}

// readHeadChecks is what the first 100 checks of each commit say. A failed
// read is logged and leaves its commits out. One GitHub refused for the rate
// limit, or failed with Retry-After, leaves out the commits not yet asked for
// too.
func (c *Client) readHeadChecks(ctx context.Context, ids []string) map[string]headRead {
	out := make(map[string]headRead, len(ids))
	for chunk := range slices.Chunk(ids, headChunkSize) {
		var resp struct {
			Nodes []struct {
				ID                string             `json:"id"`
				StatusCheckRollup *statusCheckRollup `json:"statusCheckRollup"`
			} `json:"nodes"`
		}
		if err := c.graphqlDo(ctx, headChecksQuery, map[string]any{"ids": chunk}, &resp); err != nil {
			slog.Warn("github head checks lookup failed", "forge", dashboard.ForgeGitHub, "error", err)
			if toldToStop(err) {
				break
			}

			continue
		}
		for _, n := range resp.Nodes {
			if n.StatusCheckRollup == nil || n.StatusCheckRollup.Contexts == nil {
				continue
			}
			nodes := n.StatusCheckRollup.Contexts.Nodes
			out[n.ID] = headRead{
				counts: n.StatusCheckRollup.countsKey(),
				answer: headAnswer{replaced: replacedIn(nodes), duplicates: duplicatesIn(nodes)},
			}
		}
	}

	return out
}
