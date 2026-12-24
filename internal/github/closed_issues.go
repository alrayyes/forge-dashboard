package github

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// closedIssuesPageSize is how many closed issues one repository answers per
// page. 100 is GitHub's cap for a connection.
const closedIssuesPageSize = 100

type closedIssueNode struct {
	Number      int           `json:"number"`
	Title       string        `json:"title"`
	URL         string        `json:"url"`
	CreatedAt   time.Time     `json:"createdAt"`
	ClosedAt    time.Time     `json:"closedAt"`
	StateReason string        `json:"stateReason"`
	Author      *graphqlActor `json:"author"`
	Labels      struct {
		Nodes []graphqlLabelNode `json:"nodes"`
	} `json:"labels"`
}

type closedIssuePage struct {
	Issues closedConnection[closedIssueNode] `json:"issues"`
}

// ReadClosedIssues implements dashboard.ClosedIssueReader. It asks each
// repository for the issues updated since the given time and keeps those that
// closed since then, following every page. An issue's last update is never
// before its close, so nothing that closed since is missed. GitHub can say why
// an issue closed, so CloseUnknown is never used here.
func (c *Client) ReadClosedIssues(ctx context.Context, repos []string, since time.Time) ([]dashboard.ClosedIssue, error) {
	return readClosed(ctx, c, repos,
		func(batch []closedRepo) (string, map[string]any) { return buildClosedIssuesQuery(batch, since) },
		func(repo string, page *closedIssuePage) (found []dashboard.ClosedIssue, next string) {
			for _, node := range page.Issues.Nodes {
				if node.ClosedAt.Before(since) {
					continue
				}
				found = append(found, closedIssueFrom(repo, node))
			}

			return found, page.Issues.next()
		})
}

func closedIssueFrom(repo string, n closedIssueNode) dashboard.ClosedIssue {
	reason := dashboard.CloseCompleted
	if n.StateReason == "NOT_PLANNED" || n.StateReason == "DUPLICATE" {
		reason = dashboard.CloseNotPlanned
	}

	return dashboard.ClosedIssue{
		Forge: dashboard.ForgeGitHub, Repo: repo, Number: n.Number, Title: n.Title, URL: n.URL,
		Author: authorLogin(n.Author), AuthorAvatarURL: authorAvatarURL(n.Author),
		Labels:    labelsFromNodes(n.Labels.Nodes),
		CreatedAt: n.CreatedAt, ClosedAt: n.ClosedAt, CloseReason: reason,
	}
}

// buildClosedIssuesQuery asks for each repository's closed issues under its
// own alias. Owner, name, cursor and time go in as variables, never into the
// query text.
func buildClosedIssuesQuery(batch []closedRepo, since time.Time) (string, map[string]any) {
	var query strings.Builder
	vars := map[string]any{"since": since.UTC().Format(time.RFC3339)}

	query.WriteString("query($since: DateTime!, ")
	writeClosedVars(&query, vars, batch)
	query.WriteString(") {\n  rateLimit {\n    cost\n  }\n")
	for i := range batch {
		fmt.Fprintf(&query, "  r%[1]d: repository(owner: $owner%[1]d, name: $name%[1]d) {\n    issues(states: CLOSED, first: %[2]d, after: $after%[1]d, filterBy: {since: $since}, orderBy: {field: UPDATED_AT, direction: DESC}) {\n      pageInfo { hasNextPage endCursor }\n      nodes {\n        number title url createdAt closedAt stateReason\n        author { login avatarUrl }\n        labels(first: 20) { nodes { name color } }\n      }\n    }\n  }\n", i, closedIssuesPageSize)
	}
	query.WriteString("}")

	return query.String(), vars
}
