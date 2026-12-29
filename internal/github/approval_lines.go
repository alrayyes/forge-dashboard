package github

import (
	"context"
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
		runs = append(runs, approvalRun(check.RunID, check.Name, check.URL, sha, check.HeadOwner, owner, answer.started[check.RunID]))
	}
	for _, w := range answer.waiting {
		wait := c.keptReviewWait(ctx, owner, name, w.id)
		if !slices.ContainsFunc(wait.Environments, func(e dashboard.ReviewEnvironment) bool { return e.CanApprove }) {
			continue
		}
		run := approvalRun(w.id, w.name, w.url, sha, w.headOwner, owner, w.since)
		run.Deployment = true
		runs = append(runs, run)
	}
	runs = slices.DeleteFunc(runs, func(r dashboard.ApprovalRun) bool { return c.requiredChecks.wasApproved(r.RunID) })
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

// noteApproved remembers a run approved just now: GitHub can go on calling it
// waiting for a moment, and a line must not come back for it.
func (r *requiredChecks) noteApproved(runID int64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.approved == nil {
		r.approved = map[int64]time.Time{}
	}
	for id, at := range r.approved {
		if time.Since(at) > heldRunsTTL {
			delete(r.approved, id)
		}
	}
	r.approved[runID] = time.Now()
}

func (r *requiredChecks) wasApproved(runID int64) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	at, found := r.approved[runID]

	return found && time.Since(at) <= heldRunsTTL
}
