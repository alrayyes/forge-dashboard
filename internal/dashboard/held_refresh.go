package dashboard

import (
	"context"
	"errors"
	"sync"
	"time"
)

// HeldRefresh is a webhook's read of a repository left undone, because a budget
// is at its reserve or because the read failed, so the board lags behind the
// forge.
type HeldRefresh struct {
	At    time.Time
	Forge Forge
	// Repo is the first repository held in this window.
	Repo string
	// Failed is whether the read was made and failed. The fields below are zero
	// then.
	Failed   bool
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
// each budget window holds back, and the first that fails each hour. Without it,
// nothing is recorded.
func WithHeldRefreshRecorder(r HeldRefreshRecorder) AggregatorOption {
	return func(a *Aggregator) { a.heldRefreshes.to = r }
}

// heldNotes says each budget window's hold, and each hour's failures, once.
type heldNotes struct {
	// to is nil without WithHeldRefreshRecorder.
	to HeldRefreshRecorder
	mu sync.Mutex
	// said is the windows still open that have been recorded. A forge can have
	// several, one for each installation's budget.
	said map[heldWindow]bool
}

type heldWindow struct {
	forge Forge
	// resets is in Unix seconds: the same instant can come in two zones.
	resets int64
	failed bool
}

func (n *heldNotes) news(w heldWindow, now time.Time) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.to == nil || n.said[w] {
		return false
	}
	for old := range n.said {
		if old.resets <= now.Unix() {
			delete(n.said, old)
		}
	}
	if n.said == nil {
		n.said = make(map[heldWindow]bool)
	}
	n.said[w] = true

	return true
}

func (a *Aggregator) noteHeldRefresh(ctx context.Context, forge Forge, owner, name string, resets time.Time) {
	if !a.heldRefreshes.news(heldWindow{forge: forge, resets: resets.Unix()}, a.now()) {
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

func (a *Aggregator) noteFailedRefresh(ctx context.Context, forge Forge, fullName string, err error) {
	// Cancelled by a stop or a new set of sources, which read everything again.
	if errors.Is(ctx.Err(), context.Canceled) || errors.Is(err, context.Canceled) {
		return
	}
	now := a.now()
	if !a.heldRefreshes.news(heldWindow{forge: forge, resets: now.Truncate(time.Hour).Add(time.Hour).Unix(), failed: true}, now) {
		return
	}
	a.heldRefreshes.to.RecordHeldRefresh(ctx, HeldRefresh{At: now, Forge: forge, Repo: fullName, Failed: true})
}
