package dashboard

import (
	"maps"
	"slices"
	"time"
)

// runApproved is an approval the forge accepted: the run leaves every row's
// Approval at once.
type runApproved struct {
	forge Forge
	repo  string
	runID int64
	// seq is the number of the newest fetch begun when the run was approved.
	seq uint64
}

// approvalHoldLife is how long an approval is held against older reads, far
// longer than any read runs.
const approvalHoldLife = time.Hour

type approvedRunKey struct {
	forge Forge
	repo  string
	runID int64
}

// approvalHold is an approval as older reads are judged by it.
type approvalHold struct {
	seq uint64
	at  time.Time
}

func (c runApproved) whileBehind(map[Forge]uint64) change { return c }
func (c runApproved) whileOpen(map[Forge]uint64) change   { return c }

// without is a without the run, nil when that was its last, and whether it
// listed it. a is shared with older snapshots, so it is never edited.
func (a *Approval) without(runID int64) (*Approval, bool) {
	named := func(r ApprovalRun) bool { return r.RunID == runID }
	if a == nil || !slices.ContainsFunc(a.Runs, named) {
		return a, false
	}
	runs := slices.DeleteFunc(slices.Clone(a.Runs), named)
	if len(runs) == 0 {
		return nil, true
	}

	return &Approval{Runs: runs}, true
}

// withoutRun is lines without those of the run, and whether it had any. lines is
// shared with older snapshots, so it is never edited.
func withoutRun(lines []Approval, runID int64) ([]Approval, bool) {
	named := func(a Approval) bool {
		return slices.ContainsFunc(a.Runs, func(r ApprovalRun) bool { return r.RunID == runID })
	}
	if !slices.ContainsFunc(lines, named) {
		return lines, false
	}

	return slices.DeleteFunc(slices.Clone(lines), named), true
}

// withoutReview is e with the reviews the run was waiting for made, and whether
// there were any. e is shared with older snapshots, so it is never edited.
func (e *Environments) withoutReview(runID int64) (*Environments, bool) {
	waits := func(env Environment) bool {
		return env.Attempt != nil && env.Attempt.RunID == runID && env.Attempt.CanApprove
	}
	if e == nil || !slices.ContainsFunc(e.Items, waits) {
		return e, false
	}
	out := *e
	out.Items = slices.Clone(e.Items)
	for i := range out.Items {
		if waits(out.Items[i]) {
			attempt := *out.Items[i].Attempt
			attempt.State, attempt.CanApprove, attempt.Environments = AttemptWaiting, false, nil
			out.Items[i].Attempt = &attempt
		}
	}

	return &out, true
}

func (b *board) dropApproval(c runApproved, at time.Time) bool {
	if b.approved == nil {
		b.approved = map[approvedRunKey]approvalHold{}
	}
	b.approved[approvedRunKey{c.forge, c.repo, c.runID}] = approvalHold{seq: c.seq, at: at}
	changed := false
	prs := slices.Clone(b.snap.PullRequests)
	for i := range prs {
		if prs[i].Forge != c.forge || prs[i].Repo != c.repo {
			continue
		}
		next, listed := prs[i].Approval.without(c.runID)
		prs[i].Approval, changed = next, changed || listed
	}
	branches := slices.Clone(b.snap.MainBranches)
	for i := range branches {
		if branches[i].Forge != c.forge || branches[i].FullName != c.repo {
			continue
		}
		next, listed := branches[i].Approval.without(c.runID)
		branches[i].Approval, changed = next, changed || listed
		environments, waited := branches[i].Environments.withoutReview(c.runID)
		branches[i].Environments, changed = environments, changed || waited
		lines, had := withoutRun(branches[i].DeploymentApprovals, c.runID)
		branches[i].DeploymentApprovals, changed = lines, changed || had
	}
	if changed {
		b.snap.PullRequests, b.snap.MainBranches = prs, branches
	}

	return changed
}

// withoutApproved is c without the runs approved since its read began: such a
// read still lists them. A read begun later lists what waits now, which can be
// the same run's next stage.
func (b *board) withoutApproved(c change, at time.Time) change {
	maps.DeleteFunc(b.approved, func(_ approvedRunKey, h approvalHold) bool { return at.Sub(h.at) > approvalHoldLife })
	if len(b.approved) == 0 {
		return c
	}
	switch c := c.(type) {
	case fullRead:
		c.forges = slices.Clone(c.forges)
		for i := range c.forges {
			c.forges[i].result = b.resultWithoutApproved(c.forges[i].result, c.seq)
		}

		return c
	case lateRead:
		c.read.result = b.resultWithoutApproved(c.read.result, c.seq)

		return c
	case repoRead:
		c.pullRequests = b.pullsWithoutApproved(c.pullRequests, c.seq)
		if c.branch != nil {
			c.branch = &b.branchesWithoutApproved([]MainBranch{*c.branch}, c.seq)[0]
		}

		return c
	case branchRead:
		c.branch = b.branchesWithoutApproved([]MainBranch{c.branch}, c.seq)[0]

		return c
	case pollRead:
		c.result.Pulls = b.pullsWithoutApproved(c.result.Pulls, c.seq)

		return c
	}

	return c
}

func (b *board) resultWithoutApproved(r Result, seq uint64) Result {
	r.PullRequests = b.pullsWithoutApproved(r.PullRequests, seq)
	r.MainBranches = b.branchesWithoutApproved(r.MainBranches, seq)

	return r
}

func (b *board) pullsWithoutApproved(prs []PullRequest, seq uint64) []PullRequest {
	prs = slices.Clone(prs)
	for i := range prs {
		prs[i].Approval = b.approvalWithoutApproved(prs[i].Approval, prs[i].Forge, prs[i].Repo, seq)
	}

	return prs
}

func (b *board) branchesWithoutApproved(branches []MainBranch, seq uint64) []MainBranch {
	branches = slices.Clone(branches)
	for i := range branches {
		branches[i].Approval = b.approvalWithoutApproved(branches[i].Approval, branches[i].Forge, branches[i].FullName, seq)
		branches[i].Environments = b.environmentsWithoutApproved(branches[i].Environments, branches[i].Forge, branches[i].FullName, seq)
		branches[i].DeploymentApprovals = b.linesWithoutApproved(branches[i].DeploymentApprovals, branches[i].Forge, branches[i].FullName, seq)
	}

	return branches
}

func (b *board) approvalWithoutApproved(a *Approval, forge Forge, repo string, seq uint64) *Approval {
	for run, hold := range b.approved {
		if run.forge == forge && run.repo == repo && seq <= hold.seq {
			a, _ = a.without(run.runID)
		}
	}

	return a
}

func (b *board) environmentsWithoutApproved(e *Environments, forge Forge, repo string, seq uint64) *Environments {
	for run, hold := range b.approved {
		if run.forge == forge && run.repo == repo && seq <= hold.seq {
			e, _ = e.withoutReview(run.runID)
		}
	}

	return e
}

func (b *board) linesWithoutApproved(lines []Approval, forge Forge, repo string, seq uint64) []Approval {
	for run, hold := range b.approved {
		if run.forge == forge && run.repo == repo && seq <= hold.seq {
			lines, _ = withoutRun(lines, run.runID)
		}
	}

	return lines
}

// DropApproval takes an approved run off the rows that list it and tells
// subscribers.
func (a *Aggregator) DropApproval(forge Forge, repo string, runID int64) {
	a.mu.Lock()
	next, eff := apply(a.board, runApproved{forge: forge, repo: repo, runID: runID, seq: a.fetchSeq.Load()}, time.Now())
	a.board = next
	a.mu.Unlock()

	if eff.wrote {
		a.notify(next.snap)
	}
}

// DropApproval delegates to the Aggregator, see Aggregator.DropApproval.
func (s *Service) DropApproval(forge Forge, repo string, runID int64) {
	if agg := s.aggregator(); agg != nil {
		agg.DropApproval(forge, repo, runID)
	}
}
