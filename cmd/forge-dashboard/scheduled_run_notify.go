package main

import (
	"context"
	"log/slog"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

type scheduledNotifier interface {
	ScheduledRunFailed(ctx context.Context, run dashboard.ScheduledRun)
}

// scheduledRunNotify records each finished scheduled run and tells the
// notifier about a streak of failures once (#8760). It must not block the
// delivery or refresh that reported the run, so the notifier runs on its own
// goroutine.
type scheduledRunNotify struct {
	store    *settings.Store
	notifier scheduledNotifier
	slots    chan struct{}
}

func newScheduledRunNotify(store *settings.Store, notifier scheduledNotifier) scheduledRunNotify {
	return scheduledRunNotify{store: store, notifier: notifier, slots: make(chan struct{}, maxNotifySends)}
}

// RecordScheduledRun keeps run, and notifies when it starts a streak. The
// streak is claimed even when nothing is sent, so that showing its line again
// or turning the switch on later tells nothing old.
func (n scheduledRunNotify) RecordScheduledRun(ctx context.Context, run dashboard.ScheduledRun) error {
	if err := n.store.RecordScheduledRun(ctx, run); err != nil {
		return err //nolint:wrapcheck // the store's error already says what failed
	}
	if !run.Failed {
		return nil
	}
	streak, claimed, err := n.store.ClaimScheduledFailure(ctx, run.Forge, run.Repo, run.Workflow)
	if err != nil {
		slog.WarnContext(ctx, "claiming a scheduled failure failed", "forge", run.Forge, "repo", run.Repo, "error", err)

		return nil
	}
	if !claimed || n.quiet(ctx, streak) {
		return nil
	}
	// Queued, not dropped: the claim above means no later run tells it again.
	queueDetached(ctx, n.slots, func(ctx context.Context) { n.notifier.ScheduledRunFailed(ctx, streak) })

	return nil
}

// quiet reports whether the owner keeps the streak's line off the board: hidden,
// or on a repository ignored for pull requests, which has no row. A read that
// fails leaves the notice to be sent.
func (n scheduledRunNotify) quiet(ctx context.Context, streak dashboard.ScheduledRun) bool {
	ignored, err := n.store.IgnoredRepos(ctx)
	if err != nil {
		slog.WarnContext(ctx, "reading ignored repositories failed", "error", err)
	}
	if ignored[settings.WebhookDeliveryKey(string(streak.Forge), streak.Repo)].PRs {
		return true
	}
	hidden, err := n.store.HiddenNeedsYou(ctx, time.Now())
	if err != nil {
		slog.WarnContext(ctx, "reading hidden scheduled failures failed", "error", err)
	}
	_, ok := hidden[settings.HiddenItem{
		Kind: settings.HiddenScheduledFailure, Forge: string(streak.Forge), FullName: streak.Repo, ID: streak.HideID(),
	}]

	return ok
}
