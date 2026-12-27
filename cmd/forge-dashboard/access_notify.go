package main

import (
	"context"
	"log/slog"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// accessNotifyBacklog is how many new changes wait to be sent. One read of a
// repository rarely raises more than a few.
const accessNotifyBacklog = 100

type accessNotifier interface {
	AccessChanged(ctx context.Context, c dashboard.AccessChange)
}

// accessNotify tells the owner of a new deploy key, collaborator or public
// repository (#8781). The store hands it each change the first time it is
// recorded, whether a delivery or a read raised it. A change can only be
// hidden once it is recorded, so a hidden one is never handed over again.
type accessNotify struct {
	notifier accessNotifier
	changes  chan dashboard.AccessChange
}

func newAccessNotify(notifier accessNotifier) *accessNotify {
	return &accessNotify{notifier: notifier, changes: make(chan dashboard.AccessChange, accessNotifyBacklog)}
}

// Observe takes up c without blocking. Past the backlog it is dropped, and
// stays on the board.
func (n *accessNotify) Observe(c dashboard.AccessChange) {
	select {
	case n.changes <- c:
	default:
		slog.Warn("too many access changes to notify of", "repo", c.Repo)
	}
}

// Run sends each observed change until ctx ends.
func (n *accessNotify) Run(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case c := <-n.changes:
			sendCtx, cancel := context.WithTimeout(ctx, ownPRSendLimit)
			n.notifier.AccessChanged(sendCtx, c)
			cancel()
		}
	}
}
