package api

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// scheduledRunChecks is every job of one workflow's last scheduled run. Reason
// says why there are none, when there are none.
type scheduledRunChecks struct {
	Checks []dashboard.Check `json:"checks"`
	Run    *scheduledLastRun `json:"run"`
	Reason string            `json:"reason,omitempty"`
}

// resolveScheduledRunChecks lists the jobs of the last scheduled run stored for
// one workflow of a tracked repository, whatever it ended as. Shared by
// handleScheduledRunChecks and the MCP get_scheduled_run_checks tool so the two
// can't drift.
func resolveScheduledRunChecks(ctx context.Context, deps Deps, forge, fullName, workflow string) (scheduledRunChecks, *statusError) {
	none := scheduledRunChecks{Checks: []dashboard.Check{}}
	owner, name, ok := splitFullName(fullName)
	if !ok || !validRepoSegment(owner) || !validRepoSegment(name) {
		return none, &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}
	if workflow == "" {
		return none, &statusError{status: http.StatusBadRequest, message: "workflow is required"}
	}
	src, _, serr := lookupForgeSource(ctx, deps, forge)
	if serr != nil {
		return none, serr
	}
	reader, serr := capabilityFor[dashboard.RunChecksReader](src, forge, "doesn't support listing a run's jobs")
	if serr != nil {
		return none, serr
	}
	if serr := checkJobTracked(ctx, deps, forge, fullName); serr != nil {
		return none, serr
	}
	run, serr := lastScheduledRun(ctx, deps.SettingsStore, forge, fullName, workflow)
	if serr != nil {
		return none, serr
	}
	none.Run = dashboard.ScheduledLastRunOf(&run)

	key := newRunChecksKey(forge, fullName, run)
	if deps.runChecks != nil {
		if checks, ok := deps.runChecks.get(key, time.Now()); ok {
			none.Checks = checks

			return none, nil
		}
	}
	checks, reason, serr := readRunChecks(ctx, reader, src, owner, name, run, workflow)
	if serr != nil || reason != "" {
		none.Reason = reason

		return none, serr
	}
	none.Checks = dashboard.WithLog(dashboard.LogSource{Forge: dashboard.Forge(forge), FullName: fullName}, dashboard.WithFacts(checks))
	if deps.runChecks != nil && settledRunChecks(run, none.Checks) {
		deps.runChecks.put(key, none.Checks, time.Now())
	}

	return none, nil
}

// readRunChecks asks the forge for run's jobs. A non-empty reason says why
// there are none to list, which is an answer and not an error.
func readRunChecks(ctx context.Context, reader dashboard.RunChecksReader, src dashboard.Source, owner, name string, run dashboard.ScheduleRun, workflow string) ([]dashboard.Check, string, *statusError) {
	forge, fullName := string(src.Forge()), owner+"/"+name
	checks, err := reader.RunChecks(ctx, owner, name, run, workflow)
	if tooLarge, ok := errors.AsType[*dashboard.RunTooLargeError](err); ok {
		return nil, tooLarge.Reason, nil
	}
	if err != nil && clientErrorStatus(err) == http.StatusNotFound {
		return nil, forgeLabel(forge) + " has no job list for this run. It may have expired.", nil
	}
	if err != nil {
		warnReadFailed("scheduled run job list failed", src, owner, name, "forge", forge, "repo", fullName, "run", run.ID, "error", redactURLs(err))

		return nil, "", runJobsFailure(err)
	}
	if len(checks) == 0 {
		return nil, "This run has no jobs to show.", nil
	}

	return checks, "", nil
}

// lastScheduledRun is the last scheduled run stored for one workflow of a
// repository, the one its row shows.
func lastScheduledRun(ctx context.Context, store *settings.Store, forge, fullName, workflow string) (dashboard.ScheduleRun, *statusError) {
	var none dashboard.ScheduleRun
	workflows, err := store.WorkflowSchedules(ctx)
	if err != nil {
		return none, &statusError{status: http.StatusInternalServerError, message: errCouldNotLoadSchedules.Error(), cause: err}
	}
	wanted := settings.WebhookDeliveryKey(forge, fullName)
	for _, w := range workflows {
		if w.File == workflow && w.LastRun != nil && settings.WebhookDeliveryKey(string(w.Forge), w.Repo) == wanted {
			return *w.LastRun, nil
		}
	}

	return none, &statusError{status: http.StatusNotFound, message: "no scheduled run of that workflow is listed"}
}

// handleScheduledRunChecks serves resolveScheduledRunChecks over HTTP, fetched
// on demand like a job's log.
func handleScheduledRunChecks(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		checks, serr := resolveScheduledRunChecks(r.Context(), deps, q.Get("forge"), q.Get("fullName"), q.Get("workflow"))
		if serr != nil {
			serr.write(w, r)

			return
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, checks)
	}
}
