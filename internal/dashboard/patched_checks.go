package dashboard

import (
	"slices"
	"strings"
	"time"
)

// patchedChecksWindow is how long after its read a kept list may be brought up
// to date from deliveries. The strict window (keptChecksWindow) bounds what no
// delivery can invalidate; a list that deliveries have kept current needs no
// such bound, but a list that stays on facts for ever could outlive a delivery
// that was lost, so it is read again once this has passed.
const patchedChecksWindow = 10 * time.Minute

// PatchedChecks is the kept read of a pull request's checks with the check
// deliveries that arrived since the read began applied to it, and false, a miss,
// when that cannot be shown to be the list a new read would give (#8265). A
// read costs the forge several seconds, and every check of a running pipeline
// that finishes would otherwise cause one.
//
// Fresh means all of these hold:
//
//   - The forge sends check events by webhook, and the copy was read against the
//     same head commit. The row's signature is not compared: it moves on every
//     delivery, which is what is being answered.
//   - The read began less than patchedChecksWindow ago.
//   - Something was delivered for the head since the read began, since a row
//     that moved with no delivery means one never arrived.
//   - Every check delivery since is held as a fact, the newest fact arriving at
//     or after the last delivery mark. A delivery that left no fact may have
//     said something this list lacks.
//   - Every fact since names one check of the copy and moves it forward (queued
//     to running to finished). A check the copy lacks, a later attempt, a state
//     behind the copy's, a state that can't be graded and a check the read said
//     nothing reported for are all a miss.
//   - Every workflow run delivery since names a run the copy lists a job of. A
//     run held for approval has no jobs, so its held check doesn't count.
//   - No fact that arrived since the read began was dropped from the ledger to
//     make room or for age, and none of this commit was dropped for a
//     same-named job.
//
// A delivery in the same instant as the read counts as since, so doubt is a
// miss. What a delivery doesn't carry (the required flag, workflow grouping,
// the excerpt link) stays as the read had it. The copy returned is a copy, and
// asking again gives the same answer until something else arrives.
func (a *Aggregator) PatchedChecks(forge Forge, repo string, number int, basis CheckBasis) (KeptChecks, bool) {
	s := &a.keptChecks
	s.mu.Lock()
	held, ok := s.held[keptChecksKey{forge, repo, number}]
	s.mu.Unlock()
	if !ok || basis.Head == "" || held.basis.Head != basis.Head || !checksViaWebhook(forge) {
		return KeptChecks{}, false
	}
	if a.now().Sub(held.began) >= patchedChecksWindow {
		return KeptChecks{}, false
	}

	facts, ok := a.deliveredSince(forge, repo, basis.Head, held)
	if !ok {
		return KeptChecks{}, false
	}
	checks := slices.Clone(held.checks)
	for _, f := range facts {
		if !applyFact(checks, f) {
			return KeptChecks{}, false
		}
	}

	return KeptChecks{Checks: checks, ReadAt: held.began}, true
}

// deliveredSince is the facts that arrived for the head since the read began,
// and false when the deliveries can't be shown to be all of them or can't be
// applied: nothing was delivered, a check delivery left no fact, or a run
// delivery names a run the read lists no job of.
func (a *Aggregator) deliveredSince(forge Forge, repo, head string, held keptChecksCopy) ([]CheckFact, bool) {
	key := commitKey{forge, a.credentialFor(forge), repo, head}
	if a.checkFacts.lostSince(forge, repo, head, held.began) {
		return nil, false
	}
	facts, latest := a.checkFacts.since(forge, repo, head, held.began)
	lastCheck, checkSeen := a.seen.getCommit(key)
	checkDelivered := checkSeen && !lastCheck.Before(held.began)
	runs := a.seen.runsNamedSince(key, held.began)
	if !checkDelivered && len(runs) == 0 {
		return nil, false
	}
	if checkDelivered && (len(facts) == 0 || latest.Before(lastCheck)) {
		return nil, false
	}
	for _, id := range runs {
		if id == 0 || !slices.ContainsFunc(held.checks, func(c Check) bool {
			return c.RunID == id && c.State != CheckAwaitingApproval
		}) {
			return nil, false
		}
	}

	return facts, true
}

// lostSince says whether a fact that arrived at or after since and may have been
// one of forge/repo at commit was dropped from the ledger, so the facts held may
// not be all of them.
func (l *checkLedger) lostSince(forge Forge, repo, commit string, since time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	if !l.lost.IsZero() && !l.lost.Before(since) {
		return true
	}
	for k, at := range l.lostSameName {
		if k.forge == forge && k.repo == repo && sameCommit(k.commit, strings.ToLower(commit)) && !at.Before(since) {
			return true
		}
	}

	return false
}

// since is the facts held for forge/repo at commit that arrived at or after
// since, and when the last of them arrived.
func (l *checkLedger) since(forge Forge, repo, commit string, since time.Time) ([]CheckFact, time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()

	var out []CheckFact
	var latest time.Time
	for _, v := range l.held {
		if v.Forge == forge && v.Repo == repo && sameCommit(v.Commit, commit) && !v.at.Before(since) {
			out = append(out, v.CheckFact)
			if v.at.After(latest) {
				latest = v.at
			}
		}
	}
	slices.SortFunc(out, compareFacts)

	return out, latest
}

// applyFact moves the one check of checks that f is about to the state f says,
// and says whether it could: false where f names no check, several, or one it
// can't move forward. A fact that says what the check already is changes nothing.
func applyFact(checks []Check, f CheckFact) bool {
	// Waiting is a deployment review or a wait timer, which only a read tells
	// apart.
	if !f.Status.known() || f.Status == CheckStatusWaiting {
		return false
	}
	at := checkOf(checks, f)
	if at < 0 {
		return false
	}
	c := &checks[at]
	if c.NotReported || c.WaitingFor != "" {
		return false
	}
	have, ok := stateRank(c.State)
	if !ok {
		return false
	}
	switch want := f.Status.rank(); {
	case want < have:
		return false
	case want == have:
		// Two finished states agree only when they say the same of how it ended.
		return want < 2 || c.ReportedConclusion == string(f.Conclusion)
	}

	c.State = CheckStateOf(string(f.Status), string(f.Conclusion))
	c.ReportedConclusion = ""
	if f.Status == CheckStatusCompleted {
		c.ReportedConclusion = string(f.Conclusion)
	}
	if f.URL != "" {
		c.URL = f.URL
	}
	if f.StartedAt != nil {
		c.StartedAt = f.StartedAt
	}
	if f.CompletedAt != nil {
		c.CompletedAt = f.CompletedAt
	}

	return true
}

// checkOf is the index of the one check of checks that f reports, and -1 when
// none does or several could.
func checkOf(checks []Check, f CheckFact) int {
	at := -1
	for i, c := range checks {
		if !isCheckOf(c, f) {
			continue
		}
		if at >= 0 {
			return -1
		}
		at = i
	}

	return at
}

// isCheckOf says whether c is the check f reports: the same name and run, and
// where both say an attempt or a job, the same one.
func isCheckOf(c Check, f CheckFact) bool {
	if c.Name != f.Name || c.RunID != f.RunID || !sameSort(f, c) {
		return false
	}
	if c.RunAttempt != 0 && f.Attempt != 0 && c.RunAttempt != f.Attempt {
		return false
	}

	return c.JobID == 0 || f.JobID == 0 || c.JobID == f.JobID
}

// stateRank is how far along a check's state is, in CheckStatus.rank's terms,
// and false for a state that is not one of those steps.
func stateRank(s CheckState) (int, bool) {
	switch s {
	case CheckQueued:
		return 0, true
	case CheckRunning:
		return 1, true
	case CheckSuccess, CheckFailure, CheckCancelled, CheckTimedOut, CheckSkipped:
		return 2, true
	default:
		return 0, false
	}
}
