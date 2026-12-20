package github

import (
	"context"
	"slices"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// A pull request's rollup keeps a cancelled check run after a later run of the
// same job has replaced it, as a concurrency group does when two events start a
// workflow seconds apart (#5116). settleHeadChecks reads the checks of such a
// head, as the counts can't say which run was replaced.

// mayHoldReplacedRun reports that the rollup counts a cancelled run beside
// another run that could have replaced it.
func (r *statusCheckRollup) mayHoldReplacedRun() bool {
	runs := 0
	for _, c := range r.Contexts.CheckRunCountsByState {
		runs += c.Count
	}
	cancelled := r.runsInState("CANCELLED")

	return cancelled > 0 && runs != cancelled
}

// replacedIn is how many cancelled runs among nodes a later run replaced.
func replacedIn(nodes []branchContext) int {
	var runs []dashboard.Check
	for _, n := range nodes {
		if n.Typename != "StatusContext" {
			runs = append(runs, n.asCheck())
		}
	}

	return len(runs) - len(dashboard.WithoutReplacedCancelled(runs))
}

// dropCancelled takes n replaced runs off the cancelled count. A state that
// only they kept failing then reads from what is left.
func (r *statusCheckRollup) dropCancelled(n int) {
	if n == 0 {
		return
	}
	counts := slices.Clone(r.Contexts.CheckRunCountsByState)
	for i := range counts {
		if counts[i].State == "CANCELLED" {
			counts[i].Count = max(counts[i].Count-n, 0)
		}
	}
	r.Contexts.CheckRunCountsByState = counts

	failing := r.State == "FAILURE" || r.State == "ERROR"
	if !failing || r.runsInState("CANCELLED") > 0 || r.hasFailedContext(failureKinds{heldRun: true}) {
		return
	}
	// A check nobody can grade is not a pass.
	if left := r.rawCheckCounts(); left.Running+left.Waiting+left.Unknown > 0 {
		r.State = "PENDING"
	} else {
		r.State = "SUCCESS"
	}
}

// withoutReplacedRuns is runs without the cancelled ones a later run replaced,
// for the REST reads of one commit. A check run doesn't name its workflow, so
// the head's workflow runs are read, and only when a cancelled run sits beside
// another.
func (c *Client) withoutReplacedRuns(ctx context.Context, owner, name, sha string, runs []*ghsdk.CheckRun) []*ghsdk.CheckRun {
	cancelled := func(r *ghsdk.CheckRun) bool { return checkStateFromRun(r) == dashboard.CheckCancelled }
	if !slices.ContainsFunc(runs, cancelled) || !slices.ContainsFunc(runs, func(r *ghsdk.CheckRun) bool { return !cancelled(r) }) {
		return runs
	}

	checks := make([]dashboard.Check, len(runs))
	for i, r := range runs {
		checks[i] = dashboard.Check{
			Name: r.GetName(), State: checkStateFromRun(r), URL: r.GetHTMLURL(), JobID: r.GetID(),
			ReportedConclusion: reportedConclusion(r),
		}
	}
	c.attachRuns(ctx, owner, name, sha, checks)

	kept := map[int64]bool{}
	for _, check := range dashboard.WithoutReplacedCancelled(checks) {
		kept[check.JobID] = true
	}

	return slices.DeleteFunc(slices.Clone(runs), func(r *ghsdk.CheckRun) bool { return !kept[r.GetID()] })
}
