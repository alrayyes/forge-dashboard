package dashboard

import (
	"context"
	"sync"
	"time"
)

// HeldRefresh is a webhook's read of a repository left undone because a budget
// is at its reserve, so the board lags behind the forge until it resets.
type HeldRefresh struct {
	At    time.Time
	Forge Forge
	// Repo is the first repository held in this window.
	Repo     string
	ResetsAt time.Time
	// Limit and Remaining are the budget's that holds it.
	Limit     int
	Remaining int
}

// HeldRefreshRecorder is where held webhook refreshes are handed. It must not
// block.
type HeldRefreshRecorder interface {
	RecordHeldRefresh(ctx context.Context, h HeldRefresh)
}

// WithHeldRefreshRecorder makes the aggregator hand r the first webhook refresh
// each budget window holds back. Without it, nothing is recorded.
func WithHeldRefreshRecorder(r HeldRefreshRecorder) AggregatorOption {
	return func(a *Aggregator) { a.heldRefreshes.to = r }
}

// heldNotes says each forge's hold once per window.
type heldNotes struct {
	// to is nil without WithHeldRefreshRecorder.
	to     HeldRefreshRecorder
	mu     sync.Mutex
	window map[Forge]time.Time
}

func (n *heldNotes) news(forge Forge, resets time.Time) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.to == nil || n.window[forge].Equal(resets) {
		return false
	}
	if n.window == nil {
		n.window = make(map[Forge]time.Time)
	}
	n.window[forge] = resets

	return true
}

func (a *Aggregator) noteHeldRefresh(ctx context.Context, forge Forge, owner, name string, resets time.Time) {
	if !a.heldRefreshes.news(forge, resets) {
		return
	}
	h := HeldRefresh{At: a.now(), Forge: forge, Repo: owner + "/" + name, ResetsAt: resets}
	for _, rl := range a.budgets(a.Get(), forge, owner, name) {
		if rl != nil && rl.ResetsAt.Equal(resets) {
			h.Limit, h.Remaining = rl.Limit, rl.Remaining
		}
	}
	a.heldRefreshes.to.RecordHeldRefresh(ctx, h)
}
