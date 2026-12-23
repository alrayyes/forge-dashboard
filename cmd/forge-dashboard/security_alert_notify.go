package main

import (
	"context"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// alertNotifier turns a security alert into a notification.
type alertNotifier interface {
	SecurityAlert(ctx context.Context, a dashboard.SecurityAlert)
}

// securityAlertNotify hands each new security alert the board finds to the
// notifier (#8043). It must not block the refresh that found the alert, so the
// notifier runs on its own goroutine, under a context that outlives the
// caller's.
type securityAlertNotify struct {
	notifier alertNotifier
	slots    chan struct{}
}

func newSecurityAlertNotify(notifier alertNotifier) securityAlertNotify {
	return securityAlertNotify{notifier: notifier, slots: make(chan struct{}, maxNotifySends)}
}

// RecordSecurityAlert notifies about a.
func (n securityAlertNotify) RecordSecurityAlert(ctx context.Context, a dashboard.SecurityAlert) {
	runDetached(ctx, n.slots, a.Repo, func(ctx context.Context) { n.notifier.SecurityAlert(ctx, a) })
}
