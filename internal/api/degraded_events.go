package api

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// The parts of a dashboard answer that are left empty when they can't be read,
// the subject of a degraded event.
const (
	degradedWebhookDeliveries     = "webhook_deliveries"
	degradedIgnoredRepos          = "ignored_repos"
	degradedAutoUpdateBranchRepos = "auto_update_branch_repos"
	degradedRebaseBotsRepos       = "rebase_bots_repos"
	degradedPullRequestAutoUpdate = "pull_request_auto_update"
	degradedQueuedActions         = "queued_actions"
	degradedAutoMergeIntents      = "auto_merge_intents"
	degradedHiddenPullRequests    = "hidden_pull_requests"
	degradedHiddenNeedsYou        = "hidden_needs_you"
	degradedIssueSettings         = "issue_settings"
	degradedIgnoredTitles         = "ignored_title_patterns"
	degradedMilestones            = "milestones"
	degradedPageAutoUpdate        = "page_auto_update"
)

// degradedEventWindow is how often one failing part is recorded. Every page
// load and live update reads them again, so without it a broken store would
// push older events out of the log.
const degradedEventWindow = 5 * time.Minute

type degradedEvents struct {
	coalescer *serverevent.Coalescer
}

func newDegradedEvents(sink EventRecorder, now func() time.Time) *degradedEvents {
	if sink == nil {
		return nil
	}

	return &degradedEvents{coalescer: serverevent.NewCoalescer(sink, degradedEventWindow, now)}
}

// record keeps that an answer went out without component. It holds nothing of
// err's text, only its class. A read cut off because the caller went away is
// not a failure.
func (d *degradedEvents) record(ctx context.Context, component string, err error) {
	if d == nil || errors.Is(err, context.Canceled) || errors.Is(ctx.Err(), context.Canceled) {
		return
	}
	code := "failed"
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		code = "timeout"
	case component == degradedIgnoredTitles:
		code = "invalid"
	}

	// The recorder is a buffer that never blocks and never fails.
	_ = d.coalescer.Record(context.WithoutCancel(ctx), component+" "+code, serverevent.Event{
		Type: serverevent.TypeDegraded, Severity: serverevent.SeverityWarn, Subject: component, Code: code,
	})
}

// degrade logs that a dashboard answer goes without component, and records it.
func (d Deps) degrade(ctx context.Context, message, component string, err error) {
	slog.WarnContext(ctx, message, "error", err)
	d.degraded.record(ctx, component, err)
}
