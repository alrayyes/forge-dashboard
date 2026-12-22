package main

import (
	"context"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// notifySendTimeout bounds one round of notifications, so a push service that
// hangs can't pile up goroutines.
const notifySendTimeout = 30 * time.Second

// branchNotifier turns a default branch's status change into notifications.
type branchNotifier interface {
	BranchStatusChanged(ctx context.Context, c dashboard.BranchStatusChange)
}

// branchStatusNotify records a status change as a server event, then hands it
// to the notifier (#8043). The recorder must not block the refresh that found
// the change, so the notifier runs on its own goroutine with a context that
// outlives the caller's.
type branchStatusNotify struct {
	events   branchStatusEvents
	notifier branchNotifier
}

// RecordBranchStatusChange records c and notifies about it.
func (r branchStatusNotify) RecordBranchStatusChange(ctx context.Context, c dashboard.BranchStatusChange) {
	r.events.RecordBranchStatusChange(ctx, c)
	if r.notifier == nil {
		return
	}
	detached, cancel := context.WithTimeout(context.WithoutCancel(ctx), notifySendTimeout)
	go func() {
		defer cancel()
		r.notifier.BranchStatusChanged(detached, c)
	}()
}

// RecordBranchStatusDiscard records d.
func (r branchStatusNotify) RecordBranchStatusDiscard(ctx context.Context, d dashboard.BranchStatusDiscard) {
	r.events.RecordBranchStatusDiscard(ctx, d)
}
