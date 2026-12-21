package dashboard

import "slices"

// PartialChecks is the checks the held check facts make for a commit, for a
// page to show at once while a read of the forge builds the whole list (#7891,
// #7886). It is partial by nature, never the answer. A delivery carries no
// required flag and no failure excerpt, and nothing proves the facts hold every
// check of the commit: a delivery that was missed, a job not yet created and a
// required check that hasn't reported all look like no such check. So the list
// is served marked as still loading, and the live read replaces it.
//
// Empty for a forge whose check events don't arrive by webhook, and for a
// commit with no fact held. The checks are in the shape a read gives, so the
// caller sends them the way it sends a read: through WithFacts and WithLog.
func (a *Aggregator) PartialChecks(forge Forge, repo, commit string) []Check {
	if !checksViaWebhook(forge) {
		return nil
	}

	return checksFromFacts(a.checkFacts.forCommit(forge, repo, commit))
}

// forCommit is the facts held for forge/repo at commit, in the ledger's order.
func (l *checkLedger) forCommit(forge Forge, repo, commit string) []CheckFact {
	l.mu.Lock()
	defer l.mu.Unlock()

	var out []CheckFact
	for _, v := range l.held {
		if v.Forge == forge && v.Repo == repo && sameCommit(v.Commit, commit) {
			out = append(out, v.CheckFact)
		}
	}
	slices.SortFunc(out, compareFacts)

	return out
}

func checksFromFacts(facts []CheckFact) []Check {
	var out []Check
	for _, f := range facts {
		if !f.Status.known() {
			continue
		}
		c := Check{
			Name: f.Name, State: stateOfFact(f), URL: f.URL, JobID: f.JobID,
			RunID: f.RunID, RunAttempt: f.Attempt, RunName: f.RunName, RunNumber: f.RunNumber,
			Workflow: f.Workflow, Event: f.Event, StartedAt: f.StartedAt, CompletedAt: f.CompletedAt,
		}
		if f.Status == CheckStatusCompleted {
			c.ReportedConclusion = string(f.Conclusion)
		}
		out = append(out, c)
	}

	return out
}

// stateOfFact is the state a fact's status and conclusion read as, in the words
// a GitHub read of the same check is graded in.
func stateOfFact(f CheckFact) CheckState {
	switch f.Status {
	case CheckStatusInProgress:
		return CheckRunning
	case CheckStatusQueued, CheckStatusWaiting:
		return CheckQueued
	case CheckStatusCompleted:
		switch f.Conclusion {
		case "success", "neutral":
			return CheckSuccess
		case CheckConclusionSkipped:
			return CheckSkipped
		case CheckConclusionCancelled:
			return CheckCancelled
		case CheckConclusionTimedOut:
			return CheckTimedOut
		case conclusionActionRequired:
			return CheckAwaitingApproval
		case CheckConclusionFailure, "stale", "startup_failure":
			return CheckFailure
		}
	}

	// A word nobody graded: not a failure, or a pill would turn red over it.
	return CheckUnknown
}
