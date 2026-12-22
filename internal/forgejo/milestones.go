package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// issueCounts is a milestone's open and closed issues, pull requests left out,
// as of the forge's own counts (pull requests included) being raw.
type issueCounts struct{ rawOpen, rawClosed, open, closed int }

// ReadsMilestones says the milestones list can read a repository here.
func (c *Client) ReadsMilestones() bool { return true }

// ListMilestones returns every milestone of the repository, open and closed,
// following every page. A repository with issues turned off answers 404, and
// has none. The forge's own counts include pull requests, so each milestone's
// issue-only counts come from a one item read of each state, repeated only when
// the forge's own counts have moved.
func (c *Client) ListMilestones(ctx context.Context, owner, name string) ([]dashboard.RepoMilestone, error) {
	c = c.withContext(ctx)
	path := fmt.Sprintf("/repos/%s/%s/milestones", owner, name)
	opt := gitea.ListMilestoneOption{ListOptions: gitea.ListOptions{PageSize: pageLimit}, State: gitea.StateAll}
	var out []dashboard.RepoMilestone
	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.sdk.ListRepoMilestones(owner, name, opt)
		if resp != nil && resp.Response != nil && resp.StatusCode == http.StatusNotFound {
			c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, string(dashboard.ForgeErrorNotFound))

			return nil, nil
		}
		if err != nil {
			return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, m := range batch {
			counts := c.milestoneIssueCounts(ctx, owner, name, m)
			out = append(out, dashboard.RepoMilestone{
				Forge: dashboard.ForgeForgejo, Repo: owner + "/" + name, Number: int(m.ID),
				Title: m.Title, Description: m.Description, State: dashboard.MilestoneState(m.State),
				DueOn: dueOn(m.Deadline), OpenCount: counts.open, ClosedCount: counts.closed,
				URL:       fmt.Sprintf("%s/%s/%s/milestone/%d", c.instanceURL, owner, name, m.ID),
				UpdatedAt: milestoneUpdatedAt(m),
			})
		}
		if resp.NextPage == 0 {
			return out, nil
		}
		opt.Page = resp.NextPage
	}
}

func dueOn(due *time.Time) string {
	if day := dashboard.DueDate(due); day != nil {
		return *day
	}

	return ""
}

// milestoneUpdatedAt is when the forge last changed the milestone: its own
// stamp, else when it was closed, else when it was made.
func milestoneUpdatedAt(m *gitea.Milestone) time.Time {
	switch {
	case m.Updated != nil && !m.Updated.IsZero():
		return m.Updated.UTC()
	case m.Closed != nil && !m.Closed.IsZero():
		return m.Closed.UTC()
	default:
		return m.Created.UTC()
	}
}

// milestoneIssueCounts is a milestone's issue-only counts. A read that fails
// is a warning, not a failed list: the last counts stay, or the forge's own
// (pull requests included) when none was ever read.
func (c *Client) milestoneIssueCounts(ctx context.Context, owner, name string, m *gitea.Milestone) issueCounts {
	key := fmt.Sprintf("%s/%s#%d", owner, name, m.ID)
	raw := issueCounts{rawOpen: m.OpenIssues, rawClosed: m.ClosedIssues}
	if m.OpenIssues == 0 && m.ClosedIssues == 0 {
		return raw
	}
	kept, seen := c.milestoneCounts.Load(key)
	if seen && kept.(issueCounts).rawOpen == raw.rawOpen && kept.(issueCounts).rawClosed == raw.rawClosed {
		return kept.(issueCounts)
	}
	filter := milestoneFilter(int(m.ID), m.Title)
	counted := raw
	for state, into := range map[dashboard.MilestoneIssueState]*int{
		dashboard.MilestoneIssuesOpen: &counted.open, dashboard.MilestoneIssuesClosed: &counted.closed,
	} {
		total, err := c.countIssues(ctx, owner, name, filter, state)
		if err != nil {
			slog.Warn("counting a milestone's issues failed; keeping the previous counts",
				"repo", owner+"/"+name, "milestone", m.ID, "error", err)
			if seen {
				return kept.(issueCounts)
			}
			counted.open, counted.closed = m.OpenIssues, m.ClosedIssues

			return counted
		}
		*into = total
	}
	c.milestoneCounts.Store(key, counted)

	return counted
}
