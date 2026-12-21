package github

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// milestoneIssuesQuery reads one page of one milestone's issues, with the
// milestone's own header and its issue-only counts, in one request. The
// milestone's openIssueCount and closedIssueCount include pull requests, so the
// counts come from issues(states:).totalCount instead.
const milestoneIssuesQuery = `
query($owner: String!, $name: String!, $number: Int!, $first: Int!, $after: String, $states: [IssueState!]) {
  rateLimit { cost }
  repository(owner: $owner, name: $name) {
    milestone(number: $number) {
      number
      title
      state
      dueOn
      url
      description
      createdAt
      closedAt
      open: issues(states: OPEN, first: 1) { totalCount }
      closed: issues(states: CLOSED, first: 1) { totalCount }
      issues(first: $first, after: $after, states: $states, orderBy: {field: CREATED_AT, direction: DESC}) {
        pageInfo { hasNextPage endCursor }
        nodes {
          number
          title
          url
          state
          closedAt
          authorAssociation
          author { login avatarUrl __typename }
          labels(first: 20) { nodes { name color } }
          createdAt
          updatedAt
          subIssuesSummary { total completed }
          issueDependenciesSummary { blockedBy }
          blockedBy(first: 3) { nodes { number state repository { nameWithOwner } } }
          newestComment: comments(last: 1) { totalCount nodes { createdAt author { login } } }
          closedByPullRequestsReferences(first: 5, includeClosedPrs: true) {
            nodes { number url merged repository { nameWithOwner } }
          }
        }
      }
    }
  }
}`

type milestoneIssuesResponse struct {
	Repository struct {
		Milestone *struct {
			graphqlMilestone
			Open   struct{ TotalCount int } `json:"open"`
			Closed struct{ TotalCount int } `json:"closed"`
			Issues struct {
				PageInfo struct {
					HasNextPage bool   `json:"hasNextPage"`
					EndCursor   string `json:"endCursor"`
				} `json:"pageInfo"`
				Nodes []struct {
					graphqlIssue
					State    string     `json:"state"`
					ClosedAt *time.Time `json:"closedAt"`
					ClosedBy struct {
						Nodes []closingPullRequest `json:"nodes"`
					} `json:"closedByPullRequestsReferences"`
				} `json:"nodes"`
			} `json:"issues"`
		} `json:"milestone"`
	} `json:"repository"`
}

// GetMilestoneIssues implements dashboard.MilestoneIssueReader: one GraphQL
// query for a page of owner/name's milestone number, in state, newest first.
// closedBy comes from the issue's own closing references in the same request.
func (c *Client) GetMilestoneIssues(ctx context.Context, owner, name string, number int, state dashboard.MilestoneIssueState, cursor string, limit int) (dashboard.MilestoneIssuesRead, error) {
	vars := map[string]any{"owner": owner, "name": name, "number": number, "first": limit, "states": issueStates(state)}
	if cursor != "" {
		// GitHub's cursors are base64. One that isn't was never ours.
		if _, err := base64.StdEncoding.DecodeString(cursor); err != nil {
			return dashboard.MilestoneIssuesRead{}, dashboard.ErrInvalidCursor
		}
		vars["after"] = cursor
	}

	var resp milestoneIssuesResponse
	if err := c.graphqlDo(ctx, milestoneIssuesQuery, vars, &resp); err != nil {
		// Base64 that GitHub never issued gets past the check above and is
		// refused here. GraphQL errors keep no code, so the message is the
		// only thing to tell it by, and only when a cursor was sent.
		if cursor != "" && strings.Contains(err.Error(), "valid cursor") {
			return dashboard.MilestoneIssuesRead{}, dashboard.ErrInvalidCursor
		}

		return dashboard.MilestoneIssuesRead{}, asClientError(err)
	}
	m := resp.Repository.Milestone
	if m == nil {
		return dashboard.MilestoneIssuesRead{}, notFoundMilestone(owner, name, number)
	}

	fullName := owner + "/" + name
	header := mapMilestone(&m.graphqlMilestone)
	header.OpenCount, header.ClosedCount = m.Open.TotalCount, m.Closed.TotalCount
	read := dashboard.MilestoneIssuesRead{
		Repo: fullName,
		Milestone: dashboard.MilestoneHeader{
			Number: header.Number, Title: header.Title, State: header.State, DueOn: header.DueOn, URL: header.URL,
			Description: m.Description, CreatedAt: m.CreatedAt, ClosedAt: m.ClosedAt,
		},
		OpenCount:   header.OpenCount,
		ClosedCount: header.ClosedCount,
		Items:       make([]dashboard.MilestoneIssue, 0, len(m.Issues.Nodes)),
	}
	for _, node := range m.Issues.Nodes {
		issue := mapIssue(fullName, node.graphqlIssue)
		issue.Milestone = header
		item := dashboard.MilestoneIssue{Issue: issue, State: dashboard.IssueStateOpen}
		if node.State == "CLOSED" {
			item.State = dashboard.IssueStateClosed
			item.ClosedAt = node.ClosedAt
			item.ClosedBy = closedBy(node.ClosedBy.Nodes)
		}
		read.Items = append(read.Items, item)
	}
	if m.Issues.PageInfo.HasNextPage {
		next, more := m.Issues.PageInfo.EndCursor, header.URL
		read.NextCursor, read.MoreURL = &next, &more
	}

	return read, nil
}

// issueStates is the GraphQL IssueState list for a state.
func issueStates(state dashboard.MilestoneIssueState) []string {
	switch state {
	case dashboard.MilestoneIssuesOpen:
		return []string{"OPEN"}
	case dashboard.MilestoneIssuesClosed:
		return []string{"CLOSED"}
	default:
		return []string{"OPEN", "CLOSED"}
	}
}

// closingPullRequest is one pull request an issue names as closing it.
type closingPullRequest struct {
	Number     int    `json:"number"`
	URL        string `json:"url"`
	Merged     bool   `json:"merged"`
	Repository struct {
		NameWithOwner string `json:"nameWithOwner"`
	} `json:"repository"`
}

// closedBy is the merged pull request that closed an issue. A pull request
// that is open or closed unmerged did not close it, so an issue closed by
// hand, or one that only has such references, has no closer: nil.
func closedBy(nodes []closingPullRequest) *dashboard.ClosedBy {
	for _, node := range nodes {
		if node.Merged {
			return &dashboard.ClosedBy{Repo: node.Repository.NameWithOwner, Number: node.Number, URL: node.URL}
		}
	}

	return nil
}

var errNoMilestone = errors.New("no such milestone")

func notFoundMilestone(owner, name string, number int) error {
	return &dashboard.ClientError{
		Kind: dashboard.ForgeErrorNotFound,
		Err:  fmt.Errorf("github: milestone #%d in %s/%s: %w", number, owner, name, errNoMilestone),
	}
}

// The handler finds this through dashboard.MilestoneIssueReader.
var _ dashboard.MilestoneIssueReader = (*Client)(nil)
