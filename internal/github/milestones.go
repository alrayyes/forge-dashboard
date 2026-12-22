package github

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// milestonesQuery reads one page of a repository's milestones, open and
// closed. The milestone's own openIssueCount and closedIssueCount include pull
// requests, so the counts come from issues(states:).totalCount instead.
const milestonesQuery = `
query($owner: String!, $name: String!, $after: String) {
  rateLimit { cost }
  repository(owner: $owner, name: $name) {
    milestones(first: 100, after: $after, states: [OPEN, CLOSED], orderBy: {field: NUMBER, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number
        title
        state
        dueOn
        url
        description
        createdAt
        updatedAt
        open: issues(states: OPEN, first: 1) { totalCount }
        closed: issues(states: CLOSED, first: 1) { totalCount }
      }
    }
  }
}`

type milestonesResponse struct {
	Repository *struct {
		Milestones struct {
			PageInfo struct {
				HasNextPage bool   `json:"hasNextPage"`
				EndCursor   string `json:"endCursor"`
			} `json:"pageInfo"`
			Nodes []struct {
				Number      int        `json:"number"`
				Title       string     `json:"title"`
				State       string     `json:"state"`
				DueOn       *time.Time `json:"dueOn"`
				URL         string     `json:"url"`
				Description string     `json:"description"`
				CreatedAt   time.Time  `json:"createdAt"`
				UpdatedAt   time.Time  `json:"updatedAt"`
				Open        struct {
					TotalCount int `json:"totalCount"`
				} `json:"open"`
				Closed struct {
					TotalCount int `json:"totalCount"`
				} `json:"closed"`
			} `json:"nodes"`
		} `json:"milestones"`
	} `json:"repository"`
}

var errMilestonesRepoMissing = errors.New("github: repository not found")

// ReadsMilestones says the milestones list can read a repository here.
func (c *Client) ReadsMilestones() bool { return true }

// ListMilestones returns every milestone of the repository, open and closed,
// following every page, with issue-only counts.
func (c *Client) ListMilestones(ctx context.Context, owner, name string) ([]dashboard.RepoMilestone, error) {
	var out []dashboard.RepoMilestone
	vars := map[string]any{"owner": owner, "name": name}
	for {
		var resp milestonesResponse
		if err := c.graphqlDo(ctx, milestonesQuery, vars, &resp); err != nil {
			return nil, asClientError(err)
		}
		if resp.Repository == nil {
			return nil, asClientError(fmt.Errorf("%w: %s/%s", errMilestonesRepoMissing, owner, name))
		}
		page := resp.Repository.Milestones
		for _, m := range page.Nodes {
			updated := m.UpdatedAt
			if updated.IsZero() {
				updated = m.CreatedAt
			}
			due := ""
			if day := dashboard.DueDate(m.DueOn); day != nil {
				due = *day
			}
			out = append(out, dashboard.RepoMilestone{
				Forge: dashboard.ForgeGitHub, Repo: owner + "/" + name, Number: m.Number, Title: m.Title,
				Description: m.Description, State: dashboard.MilestoneState(strings.ToLower(m.State)), DueOn: due,
				OpenCount: m.Open.TotalCount, ClosedCount: m.Closed.TotalCount, URL: m.URL, UpdatedAt: updated.UTC(),
			})
		}
		if !page.PageInfo.HasNextPage {
			return out, nil
		}
		vars["after"] = page.PageInfo.EndCursor
	}
}
