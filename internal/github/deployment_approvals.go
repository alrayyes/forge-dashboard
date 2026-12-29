package github

import (
	"context"
	"slices"
	"sync/atomic"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// maxWaitingRuns bounds the runs of one repository asked about, newest first:
// each costs a read of its waiting deployments.
const maxWaitingRuns = 20

// waitingDeployment is a run with a deployment GitHub calls waiting.
type waitingDeployment struct {
	runID    int64
	sha, tag string
}

// waitingDeploymentsOf is the runs behind every waiting deployment of nodes,
// once each. An environment's newest deployment is not the only one that can
// wait: two tags pushed one after the other both do.
func waitingDeploymentsOf(fullName, repoURL string, nodes []deploymentNode) []waitingDeployment {
	var out []waitingDeployment
	for i := range nodes {
		if nodes[i].State != "WAITING" {
			continue
		}
		d := servedDeployment(fullName, repoURL, &nodes[i])
		if d.RunID == 0 || d.FullSHA == "" || slices.ContainsFunc(out, func(w waitingDeployment) bool { return w.runID == d.RunID }) {
			continue
		}
		out = append(out, waitingDeployment{runID: d.RunID, sha: d.FullSHA, tag: d.Tag})
		if len(out) == maxWaitingRuns {
			break
		}
	}

	return out
}

// deploymentApprovals is a line for each waiting run the linked user can
// approve. The run itself is read, through the head commit's kept runs list,
// only for one of those. A rate limit sets stop, as for askForReview.
func (c *Client) deploymentApprovals(ctx context.Context, owner, name string, waiting []waitingDeployment, stop *atomic.Bool) []dashboard.Approval {
	var lines []dashboard.Approval
	for _, d := range waiting {
		wait, kept := c.requiredChecks.cachedReview(d.runID)
		if !kept {
			if stop != nil && stop.Load() {
				continue
			}
			var err error
			wait, err = c.keptReviewWait(ctx, owner, name, d.sha, d.runID)
			if rateLimited(err) && stop != nil {
				stop.Store(true)
			}
		}
		environments := c.approvableEnvironments(d.runID, wait)
		if len(environments) == 0 {
			continue
		}
		runs := c.headWorkflowRuns(ctx, owner, name, d.sha, true).waiting
		at := slices.IndexFunc(runs, func(w waitingRun) bool { return w.id == d.runID })
		if at < 0 {
			continue
		}
		run := deploymentRun(runs[at], d.sha, owner, environments)
		run.Tag = d.tag
		lines = append(lines, dashboard.Approval{Runs: []dashboard.ApprovalRun{run}})
	}

	return lines
}
