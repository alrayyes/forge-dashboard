package main

import (
	"context"
	"sync"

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
	told     *toldAlerts
}

func newSecurityAlertNotify(notifier alertNotifier) securityAlertNotify {
	return securityAlertNotify{notifier: notifier, slots: make(chan struct{}, maxNotifySends), told: &toldAlerts{}}
}

// RecordSecurityAlert notifies about a, once for an alert that has a number.
func (n securityAlertNotify) RecordSecurityAlert(ctx context.Context, a dashboard.SecurityAlert) {
	if a.Number != 0 && !n.told.first(toldAlert{a.Forge, a.Repo, a.Kind, a.Number}) {
		return
	}
	runDetached(ctx, n.slots, a.Repo, func(ctx context.Context) { n.notifier.SecurityAlert(ctx, a) })
}

// maxToldAlerts bounds the memory of alerts already told.
const maxToldAlerts = 10000

type toldAlert struct {
	forge  dashboard.Forge
	repo   string
	kind   dashboard.SecurityAlertKind
	number int
}

// toldAlerts remembers the delivered alerts already notified about, since a
// forge redelivers and two hooks can deliver one alert (#8595). It lives in the
// process: after a restart a redelivery is told again.
type toldAlerts struct {
	mu   sync.Mutex
	seen map[toldAlert]bool
}

// first reports whether a has not been told before, and remembers it.
func (t *toldAlerts) first(a toldAlert) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.seen[a] {
		return false
	}
	if t.seen == nil || len(t.seen) >= maxToldAlerts {
		t.seen = map[toldAlert]bool{}
	}
	t.seen[a] = true

	return true
}
