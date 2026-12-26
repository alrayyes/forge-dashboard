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
	sendInSlot(ctx, slots, send)
}

// queueDetached is runDetached for a send that must not be dropped: it waits
// for a slot, without holding up the caller. Only for callers that hand over
// each notice once, which bounds how many can wait.
func queueDetached(ctx context.Context, slots chan struct{}, send func(context.Context)) {
	ctx = context.WithoutCancel(ctx)
	go func() {
		slots <- struct{}{}
		sendInSlot(ctx, slots, send)
	}()
}

// sendInSlot runs send on its own goroutine and frees the slot the caller took.
// The send's time starts here, so waiting for a slot doesn't use it up.
func sendInSlot(ctx context.Context, slots chan struct{}, send func(context.Context)) {
	detached, cancel := context.WithTimeout(context.WithoutCancel(ctx), notifySendTimeout)
	go func() {
		defer func() { cancel(); <-slots }()
		send(detached)
	}()
}
