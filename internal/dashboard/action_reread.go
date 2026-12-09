package dashboard

import (
	"context"
	"slices"
	"strings"
	"time"
)

// rereadAsked is an action through this app that left these pull requests
// stale. seq is the number of the newest fetch begun before it.
type rereadAsked struct {
	forge Forge
	items []Item
	seq   uint64
}

func (c rereadAsked) whileBehind(map[Forge]uint64) change { return c }
func (c rereadAsked) whileOpen(map[Forge]uint64) change   { return c }

// Reread marks the pull request as being rechecked and has it read again,
// after an action the forge accepted. It shares the webhook debouncer, so a
// run of actions on one repository costs one batch, and waits for the budget
// as a delivery's read does. A pull request the board doesn't hold, such as a
// reopened one, has its repository read. False when the forge's source can't
// read one repository, so nothing was armed.
func (a *Aggregator) Reread(ctx context.Context, forge Forge, fullName string, number int) bool {
	held := slices.ContainsFunc(a.Get().PullRequests, func(pr PullRequest) bool {
		return pr.Forge == forge && pr.Repo == fullName && pr.Number == number
	})
	var numbers []int
	if held {
		numbers = []int{number}
	}

	return a.reread(ctx, forge, fullName, numbers, false)
}

// RereadRunning is Reread for a cancelled run. A run id names no row, so it
// reads what the board shows with checks still going in the repository, plus
// the pull request the cancel came from when number names one the board holds,
// or the whole repository when that leaves nothing.
func (a *Aggregator) RereadRunning(ctx context.Context, forge Forge, fullName string, number int) bool {
	snap := a.Get()
	var numbers []int
	for _, pr := range snap.PullRequests {
		if pr.Forge == forge && pr.Repo == fullName && (pr.Number == number || pr.CI == CIPending || len(pr.PendingChecks) > 0 || stillGoing(pr.Checks)) {
			numbers = append(numbers, pr.Number)
		}
	}
	branch := slices.ContainsFunc(snap.MainBranches, func(b MainBranch) bool {
		return b.Forge == forge && b.FullName == fullName && (b.Status == MainBranchRunning || stillGoing(b.Checks))
	})

	return a.reread(ctx, forge, fullName, numbers, branch)
}

func stillGoing(c CheckCounts) bool { return c.Running > 0 || c.Waiting > 0 }

// reread marks numbers and arms their read, with the default branch's when
// branch is set. With neither, or where they can't be read alone, it arms the
// repository's.
func (a *Aggregator) reread(ctx context.Context, forge Forge, fullName string, numbers []int, branch bool) bool {
	refresher := a.repoRefresherFor(forge)
	if refresher == nil {
		return false
	}
	owner, name, _ := strings.Cut(fullName, "/")
	items := make([]Item, 0, len(numbers))
	refs := make([]PullRequestRef, 0, len(numbers))
	for _, n := range numbers {
		items = append(items, Item{ItemPullRequest, fullName, n})
		refs = append(refs, PullRequestRef{Forge: forge, Owner: owner, Name: name, FullName: fullName, Number: n})
	}
	a.markStale(forge, items)

	_, canBranch := refresher.(MainBranchRefresher)
	named := len(refs) > 0 || branch
	alone := (len(refs) == 0 || a.pendingRefresherFor(forge) != nil) && (!branch || canBranch)
	key := string(forge) + "/" + fullName
	if named && alone {
		a.targets.want(key, refs, branch)
	} else {
		a.targets.wantWhole(key)
	}

	return a.debounce.Submit(ctx, key, a.dueRepo(ctx, forge, owner, name, fullName, nil))
}

// markStale sets the rechecking flag of items and tells subscribers.
func (a *Aggregator) markStale(forge Forge, items []Item) {
	a.mu.Lock()
	next, eff := apply(a.board, rereadAsked{forge: forge, items: items, seq: a.currentSeq()}, time.Now())
	a.board = next
	a.mu.Unlock()

	if eff.wrote {
		a.notify(next.snap)
	}
}

// Reread delegates to the Aggregator, see Aggregator.Reread. False with none
// running.
func (s *Service) Reread(ctx context.Context, forge Forge, fullName string, number int) bool {
	agg := s.aggregator()

	return agg != nil && agg.Reread(ctx, forge, fullName, number)
}

// RereadRunning delegates to the Aggregator, see Aggregator.RereadRunning.
// False with none running.
func (s *Service) RereadRunning(ctx context.Context, forge Forge, fullName string, number int) bool {
	agg := s.aggregator()

	return agg != nil && agg.RereadRunning(ctx, forge, fullName, number)
}
