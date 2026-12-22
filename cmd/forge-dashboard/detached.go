package main

import (
	"context"
	"log/slog"
)

// runDetached runs send on its own goroutine, under a context that outlives
// the caller's and ends after notifySendTimeout. It takes a slot from slots
// first: when none is free the send is dropped and logged under what, so a
// push service that hangs can't pile up goroutines.
func runDetached(ctx context.Context, slots chan struct{}, what string, send func(context.Context)) {
	select {
	case slots <- struct{}{}:
	default:
		slog.Warn("push: too many notifications in flight, one dropped", "for", what)

		return
	}
	detached, cancel := context.WithTimeout(context.WithoutCancel(ctx), notifySendTimeout)
	go func() {
		defer func() { cancel(); <-slots }()
		send(detached)
	}()
}
