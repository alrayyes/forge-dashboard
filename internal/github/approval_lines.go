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
		environments := c.approvableEnvironments(w.id, wait, nil)
		if len(environments) == 0 {
			continue
		}
		runs = append(runs, deploymentRun(w, sha, owner, environments))
	}
	if len(runs) == 0 {
		return nil
	}

	return &dashboard.Approval{Runs: runs}
}

// approvableEnvironments names, in order, the environments of the run's wait
// that the linked user can approve and hasn't. created is when each one's
// waiting deployment was created, where that is known.
func (c *Client) approvableEnvironments(runID int64, wait dashboard.ReviewWait, created map[string]time.Time) []string {
	var names []string
	for _, e := range wait.Environments {
		if e.CanApprove && !c.requiredChecks.environmentApproved(runID, e.ID, e.Name, created[e.Name]) {
			names = append(names, e.Name)
		}
	}
	slices.Sort(names)

	return names
}

func deploymentRun(w waitingRun, sha, owner string, environments []string) dashboard.ApprovalRun {
	run := approvalRun(w.id, w.name, w.url, sha, w.headOwner, owner, w.since)
	run.Deployment, run.Environments = true, environments

	return run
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
	// seen is when the newest waiting deployment known at the approval was
	// created, by environment.
	seen map[string]time.Time
	// last is when either was last approved.
	last time.Time
}

// noteApproved remembers an approval made just now: GitHub can go on calling
// the run waiting for a moment, and a line must not come back for it.
// environments are those reviewed, none when the held run itself was approved.
// seen is the run's waiting deployments as known before the approval.
func (r *requiredChecks) noteApproved(runID int64, environments []int64, seen map[string]time.Time) {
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
	run.environments, run.seen = reviewed, seen
	r.approved[runID] = run
}

func (r *requiredChecks) heldApproved(runID int64) bool {
	r.mu.Lock()
	defer r.mu.Unlock()

	return time.Since(r.approved[runID].held) <= heldRunsTTL
}

// environmentApproved reports whether the approval made just now covers this
// wait. A deployment newer than those seen then is a later wait of the run. The
// forge's own times are compared where known, so no clock skew matters.
func (r *requiredChecks) environmentApproved(runID, environment int64, name string, created time.Time) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	run := r.approved[runID]
	at := run.environments[environment]
	if time.Since(at) > heldRunsTTL {
		return false
	}
	if seen, ok := run.seen[name]; ok {
		at = seen
	}

	return !created.After(at)
}
