package dashboard

import (
	"log/slog"
	"slices"
	"time"
)

// A forge that sends no check deliveries, only one when a whole run ends
// (Forgejo's action_run_success and action_run_failure), has no check facts to
// set against a read of its jobs. What it says of a run is set against the
// run's own state in the read instead, and counted as a check comparison. Once
// that record proves the deliveries, one of them marks the rows of its commit
// as being rechecked, as a check fact does. It never sets what a row shows: the
// read the delivery causes does (#8233).

// runVerdict is how one read of a run compared with what its delivery said.
type runVerdict struct {
	runID      int64
	differs    bool
	field      string
	fact, read string
}

// compareWhole sets the run each of read's checks belongs to against the run
// held for the commit, and says what differed. A run held less than finished
// says nothing to compare, a run delivered since the read began may be newer
// than what it saw, and a read that gives no state for its run proves nothing.
// A run that agrees is counted once, however many reads meet it again. A run
// the read shows was started again is forgotten, so that only the delivery of
// its new ending is compared.
func (l *runLedger) compareWhole(forge Forge, repo, commit string, read []Check, began, at time.Time) []runVerdict {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.expire(at)
	c := l.commits[newRunCommitKey(forge, repo, commit)]
	if c == nil {
		return nil
	}
	rerun := rerunRuns(read)
	seen := map[int64]bool{}
	var out []runVerdict
	for _, chk := range read {
		if chk.Run == nil || seen[chk.RunID] || !chk.Run.Status.known() {
			continue
		}
		held, ok := c.runs[chk.RunID]
		if !ok || held.Status != CheckStatusCompleted || !held.at.Before(began) {
			continue
		}
		seen[chk.RunID] = true
		if rerun[chk.RunID] && chk.Run.Status.rank() < held.Status.rank() {
			delete(c.runs, chk.RunID)

			continue
		}
		v, counted := judgeRun(chk.RunID, held, chk.Run)
		if !counted {
			continue
		}
		if !v.differs {
			held.agreed = true
			c.runs[chk.RunID] = held
		}
		out = append(out, v)
	}
	slices.SortFunc(out, func(a, b runVerdict) int { return int(a.runID - b.runID) })

	return out
}

// rerunRuns are the runs of read with a job past its first attempt. Forgejo
// runs a run again under the same id and sends nothing when it starts, and a
// job run again alone leaves the others at their old attempt.
func rerunRuns(read []Check) map[int64]bool {
	out := map[int64]bool{}
	for _, chk := range read {
		if chk.JobAttempt > 1 {
			out[chk.RunID] = true
		}
	}

	return out
}

// judgeRun says how the read of a run compares with what its delivery said,
// and whether that is new evidence: a run that agrees was counted once already.
func judgeRun(id int64, held storedRun, read *RunFacts) (runVerdict, bool) {
	v := runVerdict{runID: id}
	switch {
	case read.Status.rank() < held.Status.rank():
		v.differs, v.field, v.fact, v.read = true, "status", string(held.Status), string(read.Status)
	case held.Conclusion != "" && read.Conclusion != "" && held.Conclusion != read.Conclusion:
		v.differs, v.field, v.fact, v.read = true, "conclusion", string(held.Conclusion), string(read.Conclusion)
	case held.Conclusion == "" || read.Conclusion == "" || held.agreed:
		return v, false
	}

	return v, true
}

// recordRunLevel counts what compareWhole found as check comparisons of forge,
// and keeps each difference with the others.
func (l *checkLedger) recordRunLevel(forge Forge, repo, commit string, found []runVerdict, at time.Time) {
	if len(found) == 0 {
		return
	}
	// Deferred first, so it saves after mu is released.
	defer l.comparisons().flush()
	l.mu.Lock()
	defer l.mu.Unlock()

	for _, v := range found {
		l.add(forge, v.field, v.differs)
		if !v.differs {
			continue
		}
		slog.Info("run delivery disagrees with a read", "forge", forge, "repo", repo, "run", v.runID,
			"field", v.field, "fact", v.fact, "read", v.read)
		l.found = append(l.found, CheckDisagreement{
			Kind: FactCheck, Forge: forge, Repo: repo, Commit: commit, Name: "run " + numberWord(v.runID),
			Field: v.field, Fact: v.fact, Read: v.read, SameVersion: true, At: at,
		})
	}
	if over := len(l.found) - maxCheckDisagreements; over > 0 {
		l.found = slices.Clone(l.found[over:])
	}
}

// compareRunLevel is CompareChecks for a forge whose runs are delivered whole.
func (a *Aggregator) compareRunLevel(forge Forge, repo, commit string, read []Check, began time.Time) {
	at := a.now()
	a.checkFacts.recordRunLevel(forge, repo, commit, a.runLedger.compareWhole(forge, repo, commit, read, began, at), at)
}

// doubtFromRun reports the run delivery f as a check fact of its commit, for a
// forge that sends no check deliveries, once the record proves them. A run run
// again sends nothing as it starts, so this marks rows only when a run ends.
func (a *Aggregator) doubtFromRun(f RunFact) {
	if checksViaWebhook(f.Forge) || !a.checkFacts.trusted(f.Forge) {
		return
	}
	a.Report(Fact{Kind: FactCheck, Forge: f.Forge, Repo: f.Repo, Commit: f.Commit})
}
