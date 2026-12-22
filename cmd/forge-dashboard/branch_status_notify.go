package main

import (
	"context"
	"log/slog"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// notifySendTimeout bounds one round of notifications, so a push service that
// hangs can't pile up goroutines.
const notifySendTimeout = 30 * time.Second

// branchNotifier turns a default branch's status change into notifications.
type branchNotifier interface {
	// Observe notes c at once and returns the send to run later.
	Observe(c dashboard.BranchStatusChange) func(ctx context.Context)
}

// maxNotifySends is how many rounds of notifications may be in flight. A push
// service that hangs can't pile up goroutines past it: the next round is
// dropped and logged instead.
const maxNotifySends = 8

// newBranchStatusNotify builds the recorder.
func newBranchStatusNotify(events branchStatusEvents, notifier branchNotifier) branchStatusNotify {
	return branchStatusNotify{events: events, notifier: notifier, slots: make(chan struct{}, maxNotifySends)}
}

// branchStatusNotify records a status change as a server event, then hands it
// to the notifier (#8043). The recorder must not block the refresh that found
// the change, so the notifier runs on its own goroutine with a context that
// outlives the caller's.
type branchStatusNotify struct {
	events   branchStatusEvents
	notifier branchNotifier
	slots    chan struct{}
}

// RecordBranchStatusChange records c and notifies about it.
func (r branchStatusNotify) RecordBranchStatusChange(ctx context.Context, c dashboard.BranchStatusChange) {
	r.events.RecordBranchStatusChange(ctx, c)
	if r.notifier == nil {
		return
	}
	// Observe inline: two changes of one branch must be seen in the order they
	// happened, which a goroutine each would not keep.
	send := r.notifier.Observe(c)
	select {
	case r.slots <- struct{}{}:
	default:
		slog.Warn("push: too many notifications in flight, one dropped", "repo", c.Repo)

		return
	}
	detached, cancel := context.WithTimeout(context.WithoutCancel(ctx), notifySendTimeout)
	go func() {
		defer func() { cancel(); <-r.slots }()
		send(detached)
	}()
}

// RecordBranchStatusDiscard records d.
func (r branchStatusNotify) RecordBranchStatusDiscard(ctx context.Context, d dashboard.BranchStatusDiscard) {
	r.events.RecordBranchStatusDiscard(ctx, d)
}
