package github

import (
	"context"
	"fmt"
	"net/url"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// historyWindow is how many of one environment's newest deployments are read.
const historyWindow = 30

var deploymentHistoryQuery = fmt.Sprintf(`query($owner: String!, $name: String!, $environment: String!) {
  rateLimit { cost }
  repository(owner: $owner, name: $name) {
    url
    deployments(first: %d, environments: [$environment], orderBy: {field: CREATED_AT, direction: DESC}) {
      nodes {
        id environment state createdAt
        commit { oid }
        ref { name prefix }
        creator { login avatarUrl url }
        latestStatus { state createdAt logUrl environmentUrl }
        statuses(first: 10) { nodes { state createdAt logUrl environmentUrl } }
      }
      pageInfo { hasNextPage }
    }
  }
}`, historyWindow)

type historyNode struct {
	deploymentNode
	Statuses struct {
		Nodes []deploymentStatusNode `json:"nodes"`
	} `json:"statuses"`
}

// GetDeploymentHistory implements dashboard.DeploymentHistorian with one query.
// Which deployment is live, and which count at all, are decided as for the
// rows (environments.go).
func (c *Client) GetDeploymentHistory(ctx context.Context, owner, name, environment string) (dashboard.DeploymentHistory, error) {
	var resp struct {
		Repository struct {
			URL         string `json:"url"`
			Deployments struct {
				Nodes    []historyNode `json:"nodes"`
				PageInfo struct {
					HasNextPage bool `json:"hasNextPage"`
				} `json:"pageInfo"`
			} `json:"deployments"`
		} `json:"repository"`
	}
	vars := map[string]any{"owner": owner, "name": name, "environment": environment}
	if err := c.graphqlDo(ctx, deploymentHistoryQuery, vars, &resp); err != nil {
		return dashboard.DeploymentHistory{}, asClientError(err)
	}

	repo := resp.Repository
	out := dashboard.DeploymentHistory{
		Environment: environment,
		More:        repo.Deployments.PageInfo.HasNextPage,
		Items:       []dashboard.DeploymentHistoryEntry{},
	}
	if repo.URL != "" {
		out.HistoryURL = repo.URL + "/deployments/" + url.PathEscape(environment)
	}

	nodes := make([]deploymentNode, len(repo.Deployments.Nodes))
	for i, n := range repo.Deployments.Nodes {
		nodes[i] = n.deploymentNode
		if n.State == "INACTIVE" {
			settle(&nodes[i], n.Statuses.Nodes, true)
		}
	}
	var live, attempt *deploymentNode
	if histories := environmentHistories(nodes); len(histories) == 1 {
		live, attempt = histories[0].live, histories[0].attempt
	}

	full := owner + "/" + name
	for i := range nodes {
		n := &nodes[i]
		var state dashboard.DeploymentHistoryState
		if outcome, ok := n.outcome(); ok {
			state = dashboard.DeploymentHistoryState(outcome)
		} else if n == attempt {
			state = c.attemptState(ctx, owner, name, full, repo.URL, n)
		} else {
			continue
		}
		out.Items = append(out.Items, dashboard.DeploymentHistoryEntry{
			State:      state,
			Live:       n == live,
			Deployment: servedDeployment(full, repo.URL, n),
		})
	}

	return out, nil
}

// attemptState is where the unfinished deployment n is, told as for a row.
func (c *Client) attemptState(ctx context.Context, owner, name, full, repoURL string, n *deploymentNode) dashboard.DeploymentHistoryState {
	env := environmentFrom(full, repoURL, environmentHistory{name: n.Environment, attempt: n})
	c.askForReview(ctx, owner, name, &env, nil)

	return dashboard.DeploymentHistoryState(env.Attempt.State)
}
