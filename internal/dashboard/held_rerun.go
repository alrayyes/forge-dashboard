package dashboard

import "slices"

// NothingToRerunOnActions is why a pull request whose head commit has no failed
// Actions job can't be rerun. The live read and an answer from held checks
// (#8969) both say it. Only a forge whose check events arrive by webhook ever
// has held checks, which is the forge with Actions jobs named this way.
const NothingToRerunOnActions = "no failed GitHub Actions job to rerun on this pull request"

// RerunnableJob reports whether c is a failed or timed-out job of a workflow
// run, the kind Rerun failed checks restarts. Another app's check and a commit
// status name no run.
func (c Check) RerunnableJob() bool {
	return c.RunID != 0 && c.JobID != 0 && (c.State == CheckFailure || c.State == CheckTimedOut)
}

// HeldFailedJob reports whether the check facts held show a job Rerun failed
// checks would restart on the pull request's head commit (#8969). False means
// only that they can't tell, never that there is none: deliveries are partial,
// so a missing fact may be one that never arrived.
//
// It takes proven deliveries, a failing row that isn't being read again, and
// nothing held that says the job's run has moved on since.
func (a *Aggregator) HeldFailedJob(forge Forge, repo string, number int) bool {
	if !checksViaWebhook(forge) || !a.checkFacts.trusted(forge) {
		return false
	}
	prs := a.Get().PullRequests
	at := slices.IndexFunc(prs, func(pr PullRequest) bool {
		return pr.Forge == forge && pr.Repo == repo && pr.Number == number
	})
	if at < 0 || prs[at].HeadSHA == "" || prs[at].Rechecking || prs[at].CI != CIFailure {
		return false
	}
	head := prs[at].HeadSHA
	facts := a.checkFacts.forCommit(forge, repo, head)
	runs := a.runLedger.runs(forge, repo, head, a.now())

	return slices.ContainsFunc(facts, func(f CheckFact) bool {
		job := Check{RunID: f.RunID, JobID: f.JobID, State: CheckStateOf(string(f.Status), string(f.Conclusion))}

		return job.RerunnableJob() && !movedOn(f, facts, runs)
	})
}

// movedOn reports whether a fact or a run held says f's run is going, or has
// had a later attempt, since f.
func movedOn(f CheckFact, facts []CheckFact, runs []RunFact) bool {
	past := func(runID, attempt int64, status CheckStatus) bool {
		return runID == f.RunID && (attempt > f.Attempt || status != CheckStatusCompleted)
	}

	return slices.ContainsFunc(facts, func(o CheckFact) bool { return past(o.RunID, o.Attempt, o.Status) }) ||
		slices.ContainsFunc(runs, func(r RunFact) bool { return past(r.RunID, r.Attempt, r.Status) })
}
