package dashboard

import (
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// untilHeldReset is how long until just after the first reset of a forge a
// background refresh would leave alone for its budget, spent or at the
// reserve. It looks back by backoffBuffer, so a pass that ends just after a
// reset, having skipped the forge just before it, still reads it. A forge that
// reports no reset has none to wait for.
func (a *Aggregator) untilHeldReset(snap Snapshot) (time.Duration, bool) {
	now := a.now()
	var wait time.Duration
	found := false
	for _, f := range snap.Forges {
		until, held := a.holdAt(now.Add(-backoffBuffer), snap, f.Forge, "", "", apistats.KindFull)
		if !held {
			continue
		}
		if d := until.Sub(now) + backoffBuffer; !found || d < wait {
			wait, found = d, true
		}
	}

	return wait, found
}

// noteBoardRead tells Run that a read has changed what is known of the
// budgets, so a wait already running can be cut to a reset.
func (a *Aggregator) noteBoardRead() {
	select {
	case a.boardRead <- struct{}{}:
	default:
	}
}

// drainBoardRead drops a pending note that the delay about to be worked out
// covers.
func (a *Aggregator) drainBoardRead() {
	select {
	case <-a.boardRead:
	default:
	}
}
