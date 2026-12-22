package main

import (
	"context"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// reviewNotifier turns a review request into a notification.
type reviewNotifier interface {
	ReviewRequested(ctx context.Context, r dashboard.ReviewRequest)
}

// reviewRequestNotify hands each review request the board finds to the
// notifier (#8043). It must not block the refresh that found the request, so
// the notifier runs on its own goroutine, under a context that outlives the
// caller's.
type reviewRequestNotify struct {
	notifier reviewNotifier
	slots    chan struct{}
}

func newReviewRequestNotify(notifier reviewNotifier) reviewRequestNotify {
	return reviewRequestNotify{notifier: notifier, slots: make(chan struct{}, maxNotifySends)}
}

// RecordReviewRequest notifies about r.
func (n reviewRequestNotify) RecordReviewRequest(ctx context.Context, r dashboard.ReviewRequest) {
	runDetached(ctx, n.slots, r.Repo, func(ctx context.Context) { n.notifier.ReviewRequested(ctx, r) })
}
