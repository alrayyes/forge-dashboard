package github

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// maxWaitingRuns bounds the runs of one repository asked about, newest first:
// each costs a read of its waiting deployments.
const maxWaitingRuns = 20

// unnamedRun names a run the commit's runs list doesn't.
const unnamedRun = "Deployment"

// waitingDeployment is a run with a deployment GitHub calls waiting.
type waitingDeployment struct {
	runID         int64
	sha, tag, url string
	// created is when the newest waiting deployment of each environment was
	// created.
	created map[string]time.Time
}

// waitingDeploymentsOf is the runs behind every waiting deployment of nodes,
// once each. An environment's newest deployment is not the only one that can
// wait: two tags pushed one after the other both do.
func waitingDeploymentsOf(fullName, repoURL string, nodes []deploymentNode) []waitingDeployment {
	var out []waitingDeployment
	for i := range nodes {
		n := &nodes[i]
		if n.State != "WAITING" {
			continue
		}
		d := servedDeployment(fullName, repoURL, n)
		if d.RunID == 0 || d.FullSHA == "" {
			continue
		}
		at := slices.IndexFunc(out, func(w waitingDeployment) bool { return w.runID == d.RunID })
		if at < 0 {
			if len(out) == maxWaitingRuns {
				continue
			}
			at = len(out)
			out = append(out, waitingDeployment{
				runID: d.RunID, sha: d.FullSHA, tag: d.Tag,
				url:     fmt.Sprintf("%s/actions/runs/%d", repoURL, d.RunID),
				created: map[string]time.Time{},
			})
		}
		if n.CreatedAt.After(out[at].created[n.Environment]) {
			out[at].created[n.Environment] = n.CreatedAt
		}
	}

	return out
}

// deploymentApprovals is a line for each waiting run the linked user can
// approve. The deployment alone says the run waits. The head commit's kept
// runs list only names it and says when it started. A rate limit sets stop, as
// for askForReview, after which nothing more is read.
func (c *Client) deploymentApprovals(ctx context.Context, owner, name string, waiting []waitingDeployment, stop *atomic.Bool) []dashboard.Approval {
	stopped := func() bool { return stop != nil && stop.Load() }
	var lines []dashboard.Approval
	for _, d := range waiting {
		wait, kept := c.requiredChecks.cachedReview(d.runID)
		if !kept {
			if stopped() {
				continue
			}
			var err error
			wait, err = c.keptReviewWait(ctx, owner, name, d.sha, d.runID)
			if rateLimited(err) && stop != nil {
				stop.Store(true)
			}
		}
		environments := c.approvableEnvironments(d.runID, wait, d.created)
		if len(environments) == 0 {
			continue
		}
		run := c.deploymentLineRun(ctx, owner, name, d, environments, stopped())
		lines = append(lines, dashboard.Approval{Runs: []dashboard.ApprovalRun{run}})
	}

	return lines
}

// deploymentLineRun is the run of one waiting deployment. Stopped by a rate
// limit, only a runs list already kept names it.
func (c *Client) deploymentLineRun(ctx context.Context, owner, name string, d waitingDeployment, environments []string, stopped bool) dashboard.ApprovalRun {
	var runs heldAnswer
	if stopped {
		runs, _ = c.requiredChecks.cachedHeld(d.sha)
	} else {
		runs = c.headWorkflowRuns(ctx, owner, name, d.sha, true)
	}
	run := approvalRun(d.runID, cmp.Or(runs.names[d.runID], unnamedRun), d.url, d.sha, "", owner, runs.started[d.runID])
	run.Deployment, run.Environments, run.Tag = true, environments, d.tag

	return run
}

// waitingSince is when the newest waiting deployment kept for each environment
// of the run was created.
func (c *Client) waitingSince(fullName string, runID int64) map[string]time.Time {
	entry, _ := c.keptEntry(fullName)
	for _, d := range entry.waiting {
		if d.runID == runID {
			return d.created
		}
	}

	return nil
}
