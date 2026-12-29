package api

import (
	"context"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// applyScheduledDelivery keeps the finished scheduled run a delivery reports
// and has the streams send again, since the run may move nothing else.
func applyScheduledDelivery(ctx context.Context, recorder dashboard.ScheduledRunRecorder, service *dashboard.Service, run *dashboard.ScheduledRun) {
	if run == nil {
		return
	}
	if err := recorder.RecordScheduledRun(ctx, *run); err != nil {
		slog.Warn("storing a scheduled run failed", "forge", run.Forge, "repo", run.Repo, "error", err)

		return
	}
	service.Republish()
}

// scheduledRecorder is what a webhook delivery's scheduled run is handed to.
func scheduledRecorder(deps Deps) dashboard.ScheduledRunRecorder {
	if deps.ScheduledRuns != nil {
		return deps.ScheduledRuns
	}

	return deps.SettingsStore
}

// addScheduledFailures puts each kept scheduled failure on its repository's
// row, with whether it can be rerun, going by forges' health. A repository with
// no row, such as an ignored one, shows none. rows is changed in place. It
// reports whether the kept runs could be read.
func addScheduledFailures(ctx context.Context, store *settings.Store, forges []dashboard.ForgeHealth, rows []dashboard.MainBranch) bool {
	runs, err := store.FailedScheduledRuns(ctx)
	if err != nil {
		slog.Warn("reading scheduled runs failed", "error", err)

		return false
	}
	var workflows []dashboard.StoredSchedule
	if len(runs) > 0 {
		// Without them no workflow reads as turned off, and the forge refuses.
		if workflows, err = store.WorkflowSchedules(ctx); err != nil {
			slog.Warn("reading scheduled workflows failed", "error", err)
		}
	}
	now := time.Now()
	failures := make(map[string][]dashboard.ScheduledFailure)
	for _, run := range runs {
		rerun := dashboard.ScheduledRerunOf(run, scheduledTurnedOff(workflows, run), forges, now)
		failure := dashboard.ScheduledFailure{
			Workflow: run.Workflow, URL: run.URL, Commit: run.Commit,
			HideID: run.HideID(), Rerun: &rerun,
		}
		if !run.FinishedAt.IsZero() {
			at := run.FinishedAt
			failure.FinishedAt = &at
		}
		key := settings.WebhookDeliveryKey(string(run.Forge), run.Repo)
		failures[key] = append(failures[key], failure)
	}
	for i := range rows {
		// Cloned: two rows of one repository must not share what is marked.
		rows[i].ScheduledFailures = slices.Clone(failures[settings.WebhookDeliveryKey(string(rows[i].Forge), rows[i].FullName)])
	}

	return true
}

// scheduledBranchRows is snap's default-branch rows with their failed
// scheduled runs, and whether those could be read.
func (b boardSettings) scheduledBranchRows(ctx context.Context, store *settings.Store, snap dashboard.Snapshot) ([]dashboard.MainBranch, bool) {
	rows := b.mainBranchRows(snap.MainBranches, snap.PullRequests)
	read := addScheduledFailures(ctx, store, snap.Forges, rows)
	markScheduledFailures(b.needsYouHides, rows)

	return rows, read
}

// scheduledTurnedOff reports whether the workflow run came from is turned off.
func scheduledTurnedOff(workflows []dashboard.StoredSchedule, run dashboard.ScheduledRun) bool {
	wanted := settings.WebhookDeliveryKey(string(run.Forge), run.Repo)

	return slices.ContainsFunc(workflows, func(w dashboard.StoredSchedule) bool {
		return w.File == run.Workflow && turnedOff(w.State) && settings.WebhookDeliveryKey(string(w.Forge), w.Repo) == wanted
	})
}

// markScheduledFailures says which of the rows' scheduled failures are hidden.
func markScheduledFailures(hides needsYouHides, rows []dashboard.MainBranch) {
	for i := range rows {
		for j := range rows[i].ScheduledFailures {
			hides.mark(&rows[i].ScheduledFailures[j].Hiding, settings.HiddenScheduledFailure, rows[i].Forge, rows[i].FullName)
		}
	}
}

// resolveScheduledFailures marks the hidden ones of rows just filled by
// addScheduledFailures, and forgets the hides of runs those no longer list.
func resolveScheduledFailures(ctx context.Context, deps Deps, rows []dashboard.MainBranch) {
	open := openItems{}
	for _, r := range rows {
		open.listed(r.Forge, []string{r.FullName})
	}
	for _, r := range rows {
		for _, f := range r.ScheduledFailures {
			open.add(r.Forge, r.FullName, f.HideID)
		}
	}
	hides, err := hidesFor(ctx, deps, settings.HiddenScheduledFailure, open)
	if err != nil {
		slog.WarnContext(ctx, "reading hidden scheduled failures failed", "error", err)

		return
	}
	markScheduledFailures(hides, rows)
}

// scheduledFingerprint is which scheduled runs rows list as failed, whatever
// their order and whether they are hidden.
func scheduledFingerprint(rows []dashboard.MainBranch) string {
	var listed []string
	for _, r := range rows {
		for _, f := range r.ScheduledFailures {
			at := ""
			if f.FinishedAt != nil {
				at = f.FinishedAt.UTC().Format(time.RFC3339)
			}
			blocked := ""
			if f.Rerun != nil {
				blocked = string(f.Rerun.Code)
			}
			listed = append(listed, strings.Join([]string{string(r.Forge), r.FullName, f.HideID, at, blocked}, "|"))
		}
	}
	slices.Sort(listed)

	return strings.Join(listed, "\n")
}
