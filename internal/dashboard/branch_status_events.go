package dashboard

import (
	"context"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// BranchSource is what brought the read that changed, or was kept from
// changing, a default branch's status.
type BranchSource string

// The kinds of read that write a default branch row.
const (
	// BranchSourceWebhook is a scoped refresh a webhook delivery asked for.
	BranchSourceWebhook BranchSource = "webhook"
	// BranchSourcePoll is the CI poll re-reading a branch that was still running.
	BranchSourcePoll BranchSource = "poll"
	// BranchSourceRefresh is a full refresh, or a read of the branch alone.
	BranchSourceRefresh BranchSource = "refresh"
)

// BranchStatusChange is one thing that happened to a default branch's status
// (#7919). With Discarded false the row went From a status To another, as the
// read that began at ObservedAt said; HeldObservedAt is when the read that
// wrote the old status began. With Discarded true a read that began at
// ObservedAt said To, was dropped because the row had been written by a read
// that began later, and the row still says From, as read at HeldObservedAt.
// A zero time means the board does not know when that read began.
type BranchStatusChange struct {
	At             time.Time
	Forge          Forge
	Repo           string
	Branch         string
	From, To       MainBranchStatus
	Source         BranchSource
	Discarded      bool
	ObservedAt     time.Time
	HeldObservedAt time.Time
}

// BranchStatusRecorder is an AutomationWriteRecorder that also takes the
// changes of a default branch's status. It must not block.
type BranchStatusRecorder interface {
	RecordBranchStatus(ctx context.Context, c BranchStatusChange)
}

// branchDiscard is a read of a default branch that apply left out because a
// read that began later had written the row.
type branchDiscard struct {
	forge  Forge
	repo   string
	status MainBranchStatus
	began  time.Time
}

// branchSourceOf is what asked for the scoped read made under ctx.
func branchSourceOf(ctx context.Context) BranchSource {
	if apistats.KindFrom(ctx) == apistats.KindCIPoll {
		return BranchSourcePoll
	}

	return BranchSourceWebhook
}

// branchRow is forge/repo's default branch row of rows.
func branchRow(rows []MainBranch, forge Forge, repo string) (MainBranch, bool) {
	for _, r := range rows {
		if r.Forge == forge && r.FullName == repo {
			return r, true
		}
	}

	return MainBranch{}, false
}

// branchStatusChanges is what changed between two boards, and what apply
// dropped, as events. A row with no earlier row has nothing to change from.
func branchStatusChanges(before, after board, dropped []branchDiscard, source BranchSource) []BranchStatusChange {
	var out []BranchStatusChange
	for _, now := range after.snap.MainBranches {
		was, ok := branchRow(before.snap.MainBranches, now.Forge, now.FullName)
		if !ok || was.Status == now.Status {
			continue
		}
		key := repoKey{now.Forge, now.FullName}
		out = append(out, BranchStatusChange{
			Forge: now.Forge, Repo: now.FullName, Branch: now.Branch, From: was.Status, To: now.Status,
			Source: source, ObservedAt: after.branchAt[key], HeldObservedAt: before.branchAt[key],
		})
	}
	for _, d := range dropped {
		held, ok := branchRow(after.snap.MainBranches, d.forge, d.repo)
		if !ok || held.Status == d.status {
			continue
		}
		out = append(out, BranchStatusChange{
			Forge: d.forge, Repo: d.repo, Branch: held.Branch, From: held.Status, To: d.status,
			Source: source, Discarded: true, ObservedAt: d.began, HeldObservedAt: after.branchAt[repoKey{d.forge, d.repo}],
		})
	}

	return out
}

// recordBranchStatus hands each change to the recorder, if it takes them.
func (a *Aggregator) recordBranchStatus(ctx context.Context, changes []BranchStatusChange) {
	r, ok := a.automationWrites.(BranchStatusRecorder)
	if !ok {
		return
	}
	ctx = context.WithoutCancel(ctx)
	for _, c := range changes {
		c.At = a.now()
		r.RecordBranchStatus(ctx, c)
	}
}
