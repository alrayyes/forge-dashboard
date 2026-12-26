package api

import (
	"context"
	"log/slog"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// applyScheduledDelivery keeps the finished scheduled run a delivery reports.
func applyScheduledDelivery(ctx context.Context, store *settings.Store, run *dashboard.ScheduledRun) {
	if run == nil {
		return
	}
	if err := store.RecordScheduledRun(ctx, *run); err != nil {
		slog.Warn("storing a scheduled run failed", "forge", run.Forge, "repo", run.Repo, "error", err)
	}
}

// addScheduledFailures puts each kept scheduled failure on its repository's
// row. A repository with no row, such as an ignored one, shows none. rows is
// changed in place.
func addScheduledFailures(ctx context.Context, store *settings.Store, rows []dashboard.MainBranch) {
	runs, err := store.FailedScheduledRuns(ctx)
	if err != nil {
		slog.Warn("reading scheduled runs failed", "error", err)

		return
	}
	failures := make(map[string][]dashboard.ScheduledFailure)
	for _, run := range runs {
		failure := dashboard.ScheduledFailure{Workflow: run.Workflow, URL: run.URL, Commit: run.Commit}
		if !run.FinishedAt.IsZero() {
			at := run.FinishedAt
			failure.FinishedAt = &at
		}
		key := settings.WebhookDeliveryKey(string(run.Forge), run.Repo)
		failures[key] = append(failures[key], failure)
	}
	for i := range rows {
		rows[i].ScheduledFailures = failures[settings.WebhookDeliveryKey(string(rows[i].Forge), rows[i].FullName)]
	}
}
