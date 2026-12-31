package api

import (
	"context"
	"log/slog"
	"slices"
	"strconv"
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

// addScheduledRuns puts each kept scheduled failure, missed scheduled run and
// inactive schedule on its repository's row, with whether it can be rerun, going by forges'
// health, or run by hand. A repository with no row, such as an ignored one,
// shows none. rows is changed in place. It reports whether the kept runs, and
// the workflows, could be read.
func addScheduledRuns(ctx context.Context, store *settings.Store, forges []dashboard.ForgeHealth, rows []dashboard.MainBranch) (runsRead, workflowsRead bool) {
	// Without them no workflow reads as turned off or missed, and the forge
	// refuses a rerun of one that is turned off.
	workflows, err := store.WorkflowSchedules(ctx)
	if err != nil {
		slog.Warn("reading scheduled workflows failed", "error", err)
	}
	workflowsRead = err == nil
	now := time.Now()
	addMissedSchedules(workflows, rows)
	addInactiveSchedules(workflows, rows)

	runs, err := store.FailedScheduledRuns(ctx)
	if err != nil {
		slog.Warn("reading scheduled runs failed", "error", err)

		return false, workflowsRead
	}
	failures := make(map[string][]dashboard.ScheduledFailure)
	for _, run := range runs {
		rerun := dashboard.ScheduledRerunOf(run, scheduledTurnedOff(workflows, run), forges, now)
		failure := dashboard.ScheduledFailure{
			Workflow: run.Workflow, Name: scheduledName(workflows, run), URL: run.URL, Commit: run.Commit,
			HideID: run.HideID(), Rerun: &rerun,
		}
		if w, ok := workflowOfRun(workflows, run); ok {
			failure.LastRunByHand = w.HandRunOfFailureLine(run.FinishedAt)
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

	return true, workflowsRead
}

// addMissedSchedules lists on each row the workflows of its repository that
// have stopped starting runs, and still want attention: the list is what Needs
// you, the branch row's mark and the counts go by.
func addMissedSchedules(workflows []dashboard.StoredSchedule, rows []dashboard.MainBranch) {
	missed := make(map[string][]dashboard.MissedScheduledRun)
	for _, w := range workflows {
		m := w.Missed()
		if m == nil || w.MissDoneByHand() {
			continue
		}
		key := settings.WebhookDeliveryKey(string(w.Forge), w.Repo)
		missed[key] = append(missed[key], dashboard.MissedScheduledRun{
			Workflow: w.File, Name: w.Name, URL: w.URL, State: w.State,
			LastRunAt: m.LastRunAt, LastRunURL: w.LastRunURL(), FirstDueAt: m.FirstDueAt, DueCount: m.DueCount,
			HideID:    w.File + "@" + strconv.FormatInt(w.NewestRunID, 10),
			RunByHand: dashboard.RunByHandOf(w.Dispatchable), LastRunByHand: w.ShownHandRun(),
		})
	}
	for i := range rows {
		rows[i].MissedSchedules = slices.Clone(missed[settings.WebhookDeliveryKey(string(rows[i].Forge), rows[i].FullName)])
	}
}

// addInactiveSchedules lists on each row the workflows of its repository that
// the forge turned off for inactivity. One turned off by hand, or in a fork,
// was meant to be, so it isn't listed.
func addInactiveSchedules(workflows []dashboard.StoredSchedule, rows []dashboard.MainBranch) {
	inactive := make(map[string][]dashboard.InactiveSchedule)
	for _, w := range workflows {
		if w.State != dashboard.WorkflowDisabledInactivity {
			continue
		}
		var turnedOnAt int64
		if !w.TurnedOnAt.IsZero() {
			turnedOnAt = w.TurnedOnAt.Unix()
		}
		key := settings.WebhookDeliveryKey(string(w.Forge), w.Repo)
		inactive[key] = append(inactive[key], dashboard.InactiveSchedule{
			Workflow: w.File, Name: w.Name, URL: w.URL,
			HideID: w.File + "@" + strconv.FormatInt(turnedOnAt, 10),
		})
	}
	for i := range rows {
		rows[i].InactiveSchedules = slices.Clone(inactive[settings.WebhookDeliveryKey(string(rows[i].Forge), rows[i].FullName)])
	}
}

// scheduledBranchRows is snap's default-branch rows with their failed and
// missed scheduled runs, and whether those could be read.
func (b boardSettings) scheduledBranchRows(ctx context.Context, store *settings.Store, snap dashboard.Snapshot) ([]dashboard.MainBranch, bool) {
	rows := b.mainBranchRows(snap.MainBranches, snap.PullRequests)
	runsRead, workflowsRead := addScheduledRuns(ctx, store, snap.Forges, rows)
	markScheduledRuns(b.needsYouHides, rows)

	return rows, runsRead && workflowsRead
}

// workflowOfRun is the kept workflow run came from.
func workflowOfRun(workflows []dashboard.StoredSchedule, run dashboard.ScheduledRun) (dashboard.StoredSchedule, bool) {
	wanted := settings.WebhookDeliveryKey(string(run.Forge), run.Repo)
	i := slices.IndexFunc(workflows, func(w dashboard.StoredSchedule) bool {
		return w.File == run.Workflow && settings.WebhookDeliveryKey(string(w.Forge), w.Repo) == wanted
	})
	if i < 0 {
		return dashboard.StoredSchedule{}, false
	}

	return workflows[i], true
}

// scheduledTurnedOff reports whether the workflow run came from is turned off.
func scheduledTurnedOff(workflows []dashboard.StoredSchedule, run dashboard.ScheduledRun) bool {
	w, ok := workflowOfRun(workflows, run)

	return ok && turnedOff(w.State)
}

// scheduledName is the name of the workflow run came from, its file name while
// that isn't known.
func scheduledName(workflows []dashboard.StoredSchedule, run dashboard.ScheduledRun) string {
	if w, ok := workflowOfRun(workflows, run); ok && w.Name != "" {
		return w.Name
	}

	return run.Workflow
}

// markScheduledRuns says which of the rows' failed and missed scheduled runs
// are hidden.
func markScheduledRuns(hides needsYouHides, rows []dashboard.MainBranch) {
	for i := range rows {
		for j := range rows[i].ScheduledFailures {
			hides.mark(&rows[i].ScheduledFailures[j].Hiding, settings.HiddenScheduledFailure, rows[i].Forge, rows[i].FullName)
		}
		for j := range rows[i].MissedSchedules {
			hides.mark(&rows[i].MissedSchedules[j].Hiding, settings.HiddenMissedSchedule, rows[i].Forge, rows[i].FullName)
		}
		for j := range rows[i].InactiveSchedules {
			hides.mark(&rows[i].InactiveSchedules[j].Hiding, settings.HiddenInactiveSchedule, rows[i].Forge, rows[i].FullName)
		}
	}
}

// resolveScheduledFailures marks the hidden ones of rows just filled by
// addScheduledRuns, and forgets the hides of failures those no longer list. A
// missed run's hide is kept: a failed read lists none.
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
	markScheduledRuns(hides, rows)
}

// missedFingerprint is one missed line's part of scheduledFingerprint.
func missedFingerprint(r dashboard.MainBranch, m dashboard.MissedScheduledRun) string {
	lastRun := ""
	if m.LastRunURL != nil {
		lastRun = *m.LastRunURL
	}

	byHand := byHandFingerprint(m.LastRunByHand)

	return strings.Join([]string{
		string(r.Forge), r.FullName, m.HideID, "missed", m.FirstDueAt.Format(time.RFC3339),
		strconv.Itoa(m.DueCount), m.RunByHand.Code, lastRun, byHand,
	}, "|")
}

// byHandFingerprint is a run by hand's part of scheduledFingerprint.
func byHandFingerprint(run *dashboard.ScheduledLastRun) string {
	if run == nil {
		return ""
	}

	return strconv.FormatInt(run.ID, 10) + " " + string(run.Status)
}

// scheduledFingerprint is which scheduled runs rows list as failed or missed,
// and which schedules as inactive, whatever their order and whether they are
// hidden.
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
			listed = append(listed, strings.Join([]string{string(r.Forge), r.FullName, f.HideID, at, blocked, byHandFingerprint(f.LastRunByHand)}, "|"))
		}
		for _, m := range r.MissedSchedules {
			listed = append(listed, missedFingerprint(r, m))
		}
		for _, s := range r.InactiveSchedules {
			listed = append(listed, strings.Join([]string{string(r.Forge), r.FullName, s.HideID, "inactive", s.Name}, "|"))
		}
	}
	slices.Sort(listed)

	return strings.Join(listed, "\n")
}
