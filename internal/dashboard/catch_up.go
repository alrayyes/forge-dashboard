package dashboard

import "time"

// RepoStamp is a Source's mark of what a repo looked like when its rows were
// read. It is saved with those rows, in the same cache row, so it never
// outlives or outruns them.
type RepoStamp struct {
	// Token is the Source's own and opaque to everything else.
	Token string `json:"token"`
	// ReadAt is when the rows were last read from the forge.
	ReadAt time.Time `json:"readAt"`
}

// StampRestorer is a Source that can take back the stamps of the repos whose
// saved rows are still good, so that its first Fetch after a start can skip
// the ones that have not moved.
type StampRestorer interface {
	RestoreStamps(stamps map[string]RepoStamp)
}

const (
	// catchUpMaxAge is the oldest saved board a start catches up from. An
	// older one is read in full.
	catchUpMaxAge = time.Hour
	// catchUpMaxReadAge is the longest a repo may go without a read before a
	// start reads it whatever its stamp says. It is longer than the cycle of
	// full passes, and stops repeated restarts from putting that off for ever.
	catchUpMaxReadAge = 3 * time.Hour
	// checksSettleAfter is how long after a change "no checks" may still mean
	// that CI has not started.
	checksSettleAfter = 10 * time.Minute
)

// savedPull is what a pull request knows that its JSON leaves out, kept so a
// row that is not read again after a start is still whole.
type savedPull struct {
	Number                  int    `json:"number"`
	BaseSHA                 string `json:"baseSha,omitempty"`
	RenovateRebaseRequested bool   `json:"renovateRebaseRequested,omitempty"`
	FailingOnlyForApproval  bool   `json:"failingOnlyForApproval,omitempty"`
	MergeQueue              bool   `json:"mergeQueue,omitempty"`
	DeploymentWaitOnly      bool   `json:"deploymentWaitOnly,omitempty"`
}

func savedPullOf(pr PullRequest) (savedPull, bool) {
	s := savedPull{
		Number: pr.Number, BaseSHA: pr.BaseSHA,
		RenovateRebaseRequested: pr.RenovateRebaseRequested, FailingOnlyForApproval: pr.FailingOnlyForApproval,
		MergeQueue: pr.MergeQueue, DeploymentWaitOnly: pr.DeploymentWaitOnly,
	}

	return s, s != savedPull{Number: pr.Number}
}

// restorePulls puts the saved facts back on the decoded pull requests.
func restorePulls(prs []PullRequest, saved []savedPull) {
	byNumber := make(map[int]savedPull, len(saved))
	for _, s := range saved {
		byNumber[s.Number] = s
	}
	for i := range prs {
		s := byNumber[prs[i].Number]
		prs[i].BaseSHA = s.BaseSHA
		prs[i].RenovateRebaseRequested = s.RenovateRebaseRequested
		prs[i].FailingOnlyForApproval = s.FailingOnlyForApproval
		prs[i].MergeQueue = s.MergeQueue
		prs[i].DeploymentWaitOnly = s.DeploymentWaitOnly
	}
}

// restorableStamp is the stamp of a saved repo when a start may skip it on the
// stamp's word. A finished check moves nothing a stamp records, and the
// webhook that would have told of it had nobody to deliver to, so only rows
// with no CI left to finish or to be run again qualify.
func restorableStamp(rows cachedRepoRows, now time.Time) (RepoStamp, bool) {
	if rows.Stamp == nil {
		return RepoStamp{}, false
	}
	stamp := *rows.Stamp
	if age := now.Sub(stamp.ReadAt); age < 0 || age > catchUpMaxReadAge {
		return RepoStamp{}, false
	}
	settledBefore := stamp.ReadAt.Add(-checksSettleAfter)
	for _, pr := range rows.PullRequests {
		if !pullSettled(pr, settledBefore) {
			return RepoStamp{}, false
		}
	}
	if rows.MainBranch != nil && !mainBranchSettled(*rows.MainBranch, settledBefore) {
		return RepoStamp{}, false
	}

	return stamp, true
}

func pullSettled(pr PullRequest, settledBefore time.Time) bool {
	if pr.ChecksIncomplete || len(pr.PendingChecks) > 0 || pr.Rechecking || pr.AwaitingWorkflowApproval {
		return false
	}
	switch pr.CI {
	case CISuccess:
		return true
	case CINone:
		return pr.UpdatedAt.Before(settledBefore)
	default:
		return false
	}
}

func mainBranchSettled(b MainBranch, settledBefore time.Time) bool {
	if b.Rechecking {
		return false
	}
	switch b.Status {
	case MainBranchPassed:
		// A row can read passed with a run still queued or running, which
		// shows as no finish time or in the counts.
		return b.FinishedAt != nil && b.Checks.Running+b.Checks.Waiting+b.Checks.Held == 0
	case MainBranchNone:
		return b.Commit == nil || b.Commit.CommittedAt == nil || b.Commit.CommittedAt.Before(settledBefore)
	default:
		return false
	}
}

// offerStamps hands src the stamps of its saved repos that are still good, and
// lets the first refresh skip repos when there is one. newest is when the saved
// board was last read.
func (a *Aggregator) offerStamps(src Source, saved map[string]cachedRepoRows, newest time.Time) {
	restorer, ok := src.(StampRestorer)
	now := a.now()
	if age := now.Sub(newest); !ok || age < 0 || age > catchUpMaxAge {
		return
	}
	stamps := map[string]RepoStamp{}
	for name, rows := range saved {
		if stamp, ok := restorableStamp(rows, now); ok {
			stamps[name] = stamp
		}
	}
	if len(stamps) == 0 {
		return
	}
	restorer.RestoreStamps(stamps)
	a.catchUp.Store(true)
}
