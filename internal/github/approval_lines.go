package github

import (
	"context"
	"maps"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// approvalOf is the runs of sha the linked user can approve, nil when there
// are none. It answers from the head commit's kept runs read, and asks about a
// waiting run's deployments only where that list has one.
func (c *Client) approvalOf(ctx context.Context, owner, name, sha string) *dashboard.Approval {
	answer := c.headWorkflowRuns(ctx, owner, name, sha, true)
	var runs []dashboard.ApprovalRun
	for _, check := range answer.checks {
		if c.requiredChecks.heldApproved(check.RunID) {
			continue
		}
		runs = append(runs, approvalRun(check.RunID, check.Name, check.URL, sha, check.HeadOwner, owner, answer.started[check.RunID]))
	}
	for _, w := range answer.waiting {
		wait, _ := c.keptReviewWait(ctx, owner, name, sha, w.id)
		if !slices.ContainsFunc(wait.Environments, func(e dashboard.ReviewEnvironment) bool {
			return e.CanApprove && !c.requiredChecks.environmentApproved(w.id, e.ID)
		}) {
			continue
		}
		run := approvalRun(w.id, w.name, w.url, sha, w.headOwner, owner, w.since)
		run.Deployment = true
		runs = append(runs, run)
	}
	if len(runs) == 0 {
		return nil
	}

	return &dashboard.Approval{Runs: runs}
}

// approvalRun is one run of the commit sha. A run that names no head
// repository is of the repository's own owner.
func approvalRun(id int64, name, url, sha, headOwner, owner string, since time.Time) dashboard.ApprovalRun {
	run := dashboard.ApprovalRun{RunID: id, Name: name, URL: url, HeadSHA: sha, HeadOwner: headOwner}
	if run.HeadOwner == "" {
		run.HeadOwner = owner
	}
	if !since.IsZero() {
		run.Since = &since
	}

	return run
}

// approvedRun is what was approved of a run: its hold, its environments, or
// both, each with when. A run held and then let start can wait on a deployment
// next, and one environment can follow another, so the run's id alone says too
// little.
type approvedRun struct {
	held         time.Time
	environments map[int64]time.Time
	// last is when either was last approved.
	last time.Time
}

// noteApproved remembers an approval made just now: GitHub can go on calling
// the run waiting for a moment, and a line must not come back for it.
// environments are those reviewed, none when the held run itself was approved.
func (r *requiredChecks) noteApproved(runID int64, environments []int64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.approved == nil {
		r.approved = map[int64]approvedRun{}
	}
	for id, run := range r.approved {
		if time.Since(run.last) > heldRunsTTL {
			delete(r.approved, id)
		}
	}
	now := time.Now()
	run := r.approved[runID]
	run.last = now
	if len(environments) == 0 {
		run.held = now
	}
	reviewed := maps.Clone(run.environments)
	if reviewed == nil {
		reviewed = map[int64]time.Time{}
	}
	for _, id := range environments {
		reviewed[id] = now
	}
	run.environments = reviewed
	r.approved[runID] = run
}

func (r *requiredChecks) heldApproved(runID int64) bool {
	r.mu.Lock()
	defer r.mu.Unlock()

	return time.Since(r.approved[runID].held) <= heldRunsTTL
}

func (r *requiredChecks) environmentApproved(runID, environment int64) bool {
	r.mu.Lock()
	defer r.mu.Unlock()

	return time.Since(r.approved[runID].environments[environment]) <= heldRunsTTL
}
