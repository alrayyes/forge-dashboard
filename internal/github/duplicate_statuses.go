package github

import (
	"context"
	"log/slog"
	"slices"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// A commit status that says what a check run of the same name says is one job
// reported twice, and the panel lists it once (#5167). The pull request query
// asks for counts only, as 100 checks of each of 50 pull requests in 50
// repositories would pass GitHub's limit on nodes, so a head whose rollup
// counts both check runs and statuses has its checks read by commit id.

// duplicateStatusesQuery reads the names and states of the given commits' checks.
const duplicateStatusesQuery = `query($ids: [ID!]!) {
  rateLimit { cost }
  nodes(ids: $ids) {
    ... on Commit {
      id
      statusCheckRollup {
        contexts(first: 100) {
          nodes {
            __typename
            ... on CheckRun { name status conclusion }
            ... on StatusContext { context state }
          }
        }
      }
    }
  }
}`

// mixedHead is the head rollup of p when it counts check runs and statuses
// both, the only one a repeat can be in.
func mixedHead(p graphqlPullRequest) (string, *statusCheckRollup, bool) {
	if len(p.Commits.Nodes) == 0 || rollupIsOfAnotherCommit(p.Commits.Nodes, p.HeadRefOid) {
		return "", nil, false
	}
	commit := p.Commits.Nodes[0].Commit
	r := commit.StatusCheckRollup
	if commit.ID == "" || r == nil || r.Contexts == nil {
		return "", nil, false
	}
	count := func(counts []stateCount) (n int) {
		for _, c := range counts {
			n += c.Count
		}

		return n
	}
	if count(r.Contexts.CheckRunCountsByState) == 0 || count(r.Contexts.StatusContextCountsByState) == 0 {
		return "", nil, false
	}

	return commit.ID, r, true
}

// dropDuplicateStatuses notes on each pull request's head rollup the statuses
// that repeat a check run, before anything reads its counts. Only a head with
// both is read, up to suiteChunkSize commits to a query. A failed read leaves
// the rollup as GitHub counted it.
func (c *Client) dropDuplicateStatuses(ctx context.Context, prs []graphqlPullRequest) {
	heads := map[string][]*statusCheckRollup{}
	var ids []string
	for _, p := range prs {
		id, r, ok := mixedHead(p)
		if !ok {
			continue
		}
		if !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
		heads[id] = append(heads[id], r)
	}

	for id, duplicates := range c.readDuplicateStatuses(ctx, ids) {
		for _, r := range heads[id] {
			r.duplicates = duplicates
		}
	}
}

// readDuplicateStatuses is how many statuses of each state repeat a check run,
// for each commit, among its first 100 checks. A failed read is logged and
// leaves its commits out.
func (c *Client) readDuplicateStatuses(ctx context.Context, ids []string) map[string]map[string]int {
	out := make(map[string]map[string]int, len(ids))
	for chunk := range slices.Chunk(ids, suiteChunkSize) {
		var resp struct {
			Nodes []struct {
				ID                string `json:"id"`
				StatusCheckRollup *struct {
					Contexts *struct {
						Nodes []branchContext `json:"nodes"`
					} `json:"contexts"`
				} `json:"statusCheckRollup"`
			} `json:"nodes"`
		}
		if err := c.graphqlDo(ctx, duplicateStatusesQuery, map[string]any{"ids": chunk}, &resp); err != nil {
			slog.Warn("github duplicate status lookup failed", "forge", dashboard.ForgeGitHub, "error", err)

			continue
		}
		for _, n := range resp.Nodes {
			if n.StatusCheckRollup != nil && n.StatusCheckRollup.Contexts != nil {
				out[n.ID] = duplicatesIn(n.StatusCheckRollup.Contexts.Nodes)
			}
		}
	}

	return out
}
