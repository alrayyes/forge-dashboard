package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// scheduledRunJobs is what GET /api/v1/checks/scheduled-run answers. Reason
// says why Jobs is empty.
type scheduledRunJobs struct {
	Jobs   []dashboard.FailedJob `json:"jobs"`
	Reason string                `json:"reason,omitempty"`
}

// resolveScheduledRunJobs lists the failed jobs of the failed scheduled run
// kept for one workflow. The run comes from what is stored, never from the
// caller. Shared by the HTTP handler and the MCP tool.
func resolveScheduledRunJobs(ctx context.Context, deps Deps, forge, fullName, workflow string) (scheduledRunJobs, *statusError) {
	none := scheduledRunJobs{Jobs: []dashboard.FailedJob{}}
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
	reader, serr := capabilityFor[dashboard.FailedRunJobsReader](src, forge, "doesn't support listing a run's jobs")
	if serr != nil {
		return none, serr
	}
	if serr := checkJobTracked(ctx, deps, forge, fullName); serr != nil {
		return none, serr
	}
	run, serr := failedScheduledRun(ctx, deps.SettingsStore, forge, fullName, workflow)
	if serr != nil {
		return none, serr
	}
	runID := run.RunID

	jobs, err := reader.FailedRunJobs(ctx, owner, name, runID)
	if tooLarge, ok := errors.AsType[*dashboard.RunTooLargeError](err); ok {
		none.Reason = tooLarge.Reason

		return none, nil
	}
	if err != nil && clientErrorStatus(err) == http.StatusNotFound {
		none.Reason = forgeLabel(forge) + " has no job list for this run. It may have expired."

		return none, nil
	}
	if err != nil {
		warnReadFailed("scheduled run job list failed", src, owner, name, "forge", forge, "repo", fullName, "run", runID, "error", redactURLs(err))

		return none, runJobsFailure(err)
	}
	if len(jobs) == 0 {
		none.Reason = "This run has no failed job to read."

		return none, nil
	}

	return scheduledRunJobs{Jobs: jobs}, nil
}

// failedScheduledRun is the failed scheduled run kept for one workflow of a
// repository.
func failedScheduledRun(ctx context.Context, store *settings.Store, forge, fullName, workflow string) (dashboard.ScheduledRun, *statusError) {
	var none dashboard.ScheduledRun
	runs, err := store.FailedScheduledRuns(ctx)
	if err != nil {
		return none, &statusError{status: http.StatusInternalServerError, message: "could not load the scheduled runs", cause: err}
	}
	wanted := settings.WebhookDeliveryKey(forge, fullName)
	for _, run := range runs {
		if run.Workflow == workflow && settings.WebhookDeliveryKey(string(run.Forge), run.Repo) == wanted {
			return run, nil
		}
	}

	return none, &statusError{status: http.StatusNotFound, message: "no failed scheduled run of that workflow is listed"}
}

// runJobsFailure is what a failed job list read tells the person.
func runJobsFailure(err error) *statusError {
	switch status := clientErrorStatus(err); status {
	case http.StatusForbidden:
		return &statusError{status: status, message: "the forge refused to list this run's jobs"}
	case http.StatusTooManyRequests:
		return &statusError{status: status, message: "the forge is limiting requests; try again shortly"}
	default:
		return &statusError{status: http.StatusBadGateway, message: "the run's jobs could not be read"}
	}
}

// handleScheduledRunJobs serves resolveScheduledRunJobs over HTTP, fetched on
// demand like a job's log.
func handleScheduledRunJobs(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		jobs, serr := resolveScheduledRunJobs(r.Context(), deps, q.Get("forge"), q.Get("fullName"), q.Get("workflow"))
		if serr != nil {
			serr.write(w, r)

			return
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, jobs)
	}
}
