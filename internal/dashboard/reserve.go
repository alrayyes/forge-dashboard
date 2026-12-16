package dashboard

import (
	"slices"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

const (
	// reserveFraction of a forge's budget is held back for the person at the
	// keyboard: background work stops short of it.
	reserveFraction = 0.10
	// reserveFloor is the least a reserve ever is, so a small budget still
	// leaves room for a few clicks. It never exceeds half the budget.
	reserveFloor = 50
	// costWindow is how many recent full refreshes a forge's cost is read from.
	costWindow = 3
)

// reserveOf is how much of rl is kept for user actions.
func reserveOf(rl RateLimit) int {
	return min(max(reserveFloor, int(float64(rl.Limit)*reserveFraction)), rl.Limit/2)
}

// costKey says which of a forge's budgets a full refresh was seen spending.
type costKey struct {
	forge   Forge
	graphQL bool
}

// reserveLedger remembers what the last few full refreshes cost, so a
// refresh is held back when it would cross the reserve, not only when it
// starts under it. It predicts the dearest of them: one refresh the ETag cache
// answered for nothing, or one that skipped a repo, says little about the next
// that goes to the forge.
type reserveLedger struct {
	mu   sync.Mutex
	cost map[costKey][]int
}

// lastCost is the dearest of the recent refreshes, or 0 before any was seen.
func (l *reserveLedger) lastCost(k costKey) int {
	l.mu.Lock()
	defer l.mu.Unlock()

	return slices.Max(append([]int{0}, l.cost[k]...))
}

func (l *reserveLedger) record(k costKey, points int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.cost == nil {
		l.cost = make(map[costKey][]int)
	}
	l.cost[k] = append(l.cost[k], points)
	if over := len(l.cost[k]) - costWindow; over > 0 {
		l.cost[k] = l.cost[k][over:]
	}
}

// noteSpend learns what each Source's full refresh took from its budgets. It
// takes the Source's own count, not the fall in Remaining between two
// snapshots, which also holds every call that ran in between. A Source that
// did not measure or failed leaves the earlier figures alone. A refresh that
// skipped some repos still teaches what the others cost, or a repo that never
// reads would keep the hold from ever learning. A REST count of zero is a
// sample like any other, since a cached answer is free, but the hold goes by
// the dearest recent one.
func (a *Aggregator) noteSpend(results []sourceResult) {
	for i, r := range results {
		a.noteSpendOf(i, r.Result)
	}
}

// noteSpendOf is noteSpend for source i's result alone.
func (a *Aggregator) noteSpendOf(i int, r Result) {
	if r.Spent == nil || !r.Health.Reachable || r.Health.Error != "" {
		return
	}
	forge := a.sources[i].Forge()
	// A GraphQL fetch that worked cost at least a point, so none reported
	// is no measurement. REST can cost nothing: the cache answered.
	if r.Spent.GraphQL > 0 {
		a.reserve.record(costKey{forge, true}, r.Spent.GraphQL)
	}
	a.reserve.record(costKey{forge, false}, r.Spent.REST)
}

// budgetHold reports whether background work of this kind should not call
// forge now. Background work waits when it would leave either budget at or
// under its reserve, REST work included when only GraphQL is low and the
// reverse: one check is simpler than tracking which budget each kind spends. A
// budget the forge does not report has no reserve, so Forgejo is never held.
// User actions never ask.
func (a *Aggregator) budgetHold(snap Snapshot, forge Forge, kind apistats.Kind) bool {
	_, held := a.holdFor(snap, forge, "", "", kind)

	return held
}

// holdFor is budgetHold for work on one repo, or on the whole account when
// owner and name are empty. A held answer comes with the time the last of the
// budgets holding it resets.
func (a *Aggregator) holdFor(snap Snapshot, forge Forge, owner, name string, kind apistats.Kind) (until time.Time, held bool) {
	return a.holdAt(a.now(), snap, forge, owner, name, kind)
}

// holdAt is holdFor as of now: a window that reset before it holds nothing.
func (a *Aggregator) holdAt(now time.Time, snap Snapshot, forge Forge, owner, name string, kind apistats.Kind) (until time.Time, held bool) {
	for i, rl := range a.budgets(snap, forge, owner, name) {
		if rl == nil || rl.Limit <= 0 || !rl.ResetsAt.After(now) {
			continue
		}
		left := rl.Remaining
		if kind == apistats.KindFull {
			left -= a.reserve.lastCost(costKey{forge, i == 0})
		}
		if left > reserveOf(*rl) {
			continue
		}
		held = true
		if rl.ResetsAt.After(until) {
			until = rl.ResetsAt
		}
	}

	return until, held
}

// budgets is forge's GraphQL and REST budgets, in that order: what its Source
// last heard where it can say, and what the snapshot carries where it cannot.
// The snapshot's figures are only as new as the last full refresh.
func (a *Aggregator) budgets(snap Snapshot, forge Forge, owner, name string) [2]*RateLimit {
	h, _ := healthOf(snap, forge)
	out := [2]*RateLimit{h.RateLimitGraphQL, h.RateLimitREST}
	r, ok := a.sourceFor(forge).(BudgetReporter)
	if !ok {
		return out
	}
	graphQL, rest := r.LatestBudgets(owner, name)
	for i, latest := range [2]*RateLimit{graphQL, rest} {
		if latest != nil {
			out[i] = latest
		}
	}

	return out
}

// leftAtReserve reports whether a background full refresh should leave forge
// alone, since what is left is for the person clicking. The result then holds
// the last rows and the figures that held it, not the older ones. A forge no
// refresh has read yet is never left alone: there is nothing to show for it.
func (a *Aggregator) leftAtReserve(earlier Snapshot, forge Forge) (Result, bool) {
	health, known := healthOf(earlier, forge)
	if !known {
		return Result{}, false
	}
	until, held := a.holdFor(earlier, forge, "", "", apistats.KindFull)
	if !held {
		return Result{}, false
	}
	budgets := a.budgets(earlier, forge, "", "")
	health.RateLimitGraphQL, health.RateLimitREST = budgets[0], budgets[1]
	health.RefreshHeldUntil = &until

	return carryOver(Result{Health: notSlow(health)}, earlier, forge), true
}
