package dashboard

import (
	"slices"
	"time"
)

// runApproved is an approval the forge accepted: the run leaves every row's
// Approval at once, whatever the next read finds.
type runApproved struct {
	forge Forge
	repo  string
	runID int64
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

func (b *board) dropApproval(c runApproved) bool {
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
	}
	if changed {
		b.snap.PullRequests, b.snap.MainBranches = prs, branches
	}

	return changed
}

// DropApproval takes an approved run off the rows that list it and tells
// subscribers.
func (a *Aggregator) DropApproval(forge Forge, repo string, runID int64) {
	a.mu.Lock()
	next, eff := apply(a.board, runApproved{forge: forge, repo: repo, runID: runID}, time.Now())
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
