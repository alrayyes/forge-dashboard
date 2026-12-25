package github

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// A first read, or one after a long gap, takes full pages. A later poll covers
// minutes, so it asks for few: GitHub charges for what a page could hold.
const (
	closedPullsPageSize      = 100
	closedPullsPollPageSize  = 20
	closedPullsSmallPageSpan = 24 * time.Hour
)

type closedPullNode struct {
	Number    int           `json:"number"`
	Title     string        `json:"title"`
	URL       string        `json:"url"`
	CreatedAt time.Time     `json:"createdAt"`
	UpdatedAt time.Time     `json:"updatedAt"`
	ClosedAt  time.Time     `json:"closedAt"`
	MergedAt  *time.Time    `json:"mergedAt"`
	Author    *graphqlActor `json:"author"`
	Labels    struct {
		Nodes []graphqlLabelNode `json:"nodes"`
	} `json:"labels"`
}

type closedPullPage struct {
	PullRequests closedConnection[closedPullNode] `json:"pullRequests"`
}

// ReadClosedPullRequests implements dashboard.ClosedPullRequestReader. GitHub's
// pull request connection takes no "since", so it reads the closed and merged
// ones most recently updated first and stops at the first updated before the
// time: a close is an update, so nothing that closed since lies beyond it.
func (c *Client) ReadClosedPullRequests(ctx context.Context, repos []string, since time.Time) ([]dashboard.ClosedPullRequest, error) {
	size := closedPullsPageSize
	if time.Since(since) <= closedPullsSmallPageSpan {
		size = closedPullsPollPageSize
	}

	return readClosed(ctx, c, repos,
		func(batch []closedRepo) (string, map[string]any) { return buildClosedPullsQuery(batch, size) },
		func(repo string, page *closedPullPage) (found []dashboard.ClosedPullRequest, next string) {
			next = page.PullRequests.next()
			for _, node := range page.PullRequests.Nodes {
				if node.UpdatedAt.Before(since) {
					return found, ""
				}
				if !node.ClosedAt.Before(since) {
					found = append(found, closedPullFrom(repo, node))
				}
			}

			return found, next
		})
}

func closedPullFrom(repo string, n closedPullNode) dashboard.ClosedPullRequest {
	return dashboard.ClosedPullRequest{
		Forge: dashboard.ForgeGitHub, Repo: repo, Number: n.Number, Title: n.Title, URL: n.URL,
		Author: authorLogin(n.Author), AuthorAvatarURL: authorAvatarURL(n.Author),
		Labels:    labelsFromNodes(n.Labels.Nodes),
		CreatedAt: n.CreatedAt, ClosedAt: n.ClosedAt, MergedAt: n.MergedAt,
	}
}

// buildClosedPullsQuery asks for each repository's closed and merged pull
// requests under its own alias.
func buildClosedPullsQuery(batch []closedRepo, size int) (string, map[string]any) {
	var query strings.Builder
	vars := map[string]any{}

	query.WriteString("query(")
	writeClosedVars(&query, vars, batch)
	query.WriteString(") {\n  rateLimit {\n    cost\n  }\n")
	for i := range batch {
		fmt.Fprintf(&query, "  r%[1]d: repository(owner: $owner%[1]d, name: $name%[1]d) {\n    pullRequests(states: [CLOSED, MERGED], first: %[2]d, after: $after%[1]d, orderBy: {field: UPDATED_AT, direction: DESC}) {\n      pageInfo { hasNextPage endCursor }\n      nodes {\n        number title url createdAt updatedAt closedAt mergedAt\n        author { login avatarUrl }\n        labels(first: 20) { nodes { name color } }\n      }\n    }\n  }\n", i, size)
	}
	query.WriteString("}")

	return query.String(), vars
}
