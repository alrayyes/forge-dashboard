package github

import (
	"context"
	"fmt"
	"slices"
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
	Issues struct {
		PageInfo struct {
			HasNextPage bool   `json:"hasNextPage"`
			EndCursor   string `json:"endCursor"`
		} `json:"pageInfo"`
		Nodes []closedIssueNode `json:"nodes"`
	} `json:"issues"`
}

// closedRepo is one repository's read in flight: where to resume, once its
// first page said there is more.
type closedRepo struct {
	owner, name, full string
	after             string
}

// ReadClosedIssues implements dashboard.ClosedIssueReader. It asks each
// repository for the issues updated since the given time and keeps those that
// closed since then, following every page. An issue's last update is never
// before its close, so nothing that closed since is missed. A batch of
// appRepoBatchSize repositories shares one request, so a read with nothing new
// costs one request per batch. A repository GitHub cannot find, or will not
// show, is skipped; any other failure fails the read, so the caller's cursor
// stays where it was. GitHub can say why an issue closed, so CloseUnknown is
// never used here.
func (c *Client) ReadClosedIssues(ctx context.Context, repos []string, since time.Time) ([]dashboard.ClosedIssue, error) {
	var out []dashboard.ClosedIssue
	pending := make([]closedRepo, 0, len(repos))
	for _, full := range repos {
		owner, name, ok := strings.Cut(full, "/")
		if ok {
			pending = append(pending, closedRepo{owner: owner, name: name, full: full})
		}
	}

	for len(pending) > 0 {
		batch := pending[:min(appRepoBatchSize, len(pending))]
		rest := pending[len(batch):]
		more, found, err := c.readClosedBatch(ctx, batch, since)
		if err != nil {
			return nil, err
		}
		out = append(out, found...)
		pending = append(slices.Clone(more), rest...)
	}

	return out, nil
}

// readClosedBatch reads one page of each repository in the batch, and returns
// the repositories that have another page.
func (c *Client) readClosedBatch(ctx context.Context, batch []closedRepo, since time.Time) (more []closedRepo, found []dashboard.ClosedIssue, err error) {
	query, vars := buildClosedIssuesQuery(batch, since)
	aliases := make([]string, len(batch))
	for i := range batch {
		aliases[i] = fmt.Sprintf("r%d", i)
	}
	var resp map[string]*closedIssuePage
	failed, err := c.graphqlDoPartial(withOnlyPermanentPartial(ctx), query, vars, aliases, &resp)
	if err != nil {
		return nil, nil, err
	}

	for i, repo := range batch {
		page := resp[aliases[i]]
		if _, bad := failed[aliases[i]]; bad || page == nil {
			continue
		}
		for _, node := range page.Issues.Nodes {
			if node.ClosedAt.Before(since) {
				continue
			}
			found = append(found, closedIssueFrom(repo.full, node))
		}
		if page.Issues.PageInfo.HasNextPage {
			repo.after = page.Issues.PageInfo.EndCursor
			more = append(more, repo)
		}
	}

	return more, found, nil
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
	for i, repo := range batch {
		fmt.Fprintf(&query, "$owner%[1]d: String!, $name%[1]d: String!, $after%[1]d: String, ", i)
		vars[fmt.Sprintf("owner%d", i)] = repo.owner
		vars[fmt.Sprintf("name%d", i)] = repo.name
		if repo.after != "" {
			vars[fmt.Sprintf("after%d", i)] = repo.after
		}
	}
	query.WriteString(") {\n  rateLimit {\n    cost\n  }\n")
	for i := range batch {
		fmt.Fprintf(&query, "  r%[1]d: repository(owner: $owner%[1]d, name: $name%[1]d) {\n    issues(states: CLOSED, first: %[2]d, after: $after%[1]d, filterBy: {since: $since}, orderBy: {field: UPDATED_AT, direction: DESC}) {\n      pageInfo { hasNextPage endCursor }\n      nodes {\n        number title url createdAt closedAt stateReason\n        author { login avatarUrl }\n        labels(first: 20) { nodes { name color } }\n      }\n    }\n  }\n", i, closedIssuesPageSize)
	}
	query.WriteString("}")

	return query.String(), vars
}
