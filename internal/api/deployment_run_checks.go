package api

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// deploymentRunChecks is every job of one run that deployed to an environment.
// Reason says why there are none, when there are none.
type deploymentRunChecks struct {
	Checks []dashboard.Check `json:"checks"`
	Run    *deploymentRun    `json:"run"`
	Reason string            `json:"reason,omitempty"`
}

// deploymentRun is the run as the environment's deployment names it.
type deploymentRun struct {
	ID     int64  `json:"id"`
	URL    string `json:"url"`
	Commit string `json:"commit"`
}

// resolveDeploymentRunChecks lists the jobs of a run that one of a tracked
// repository's environments shows, so a caller can't have the forge asked
// about any other. Shared by handleDeploymentRunChecks and the MCP
// get_deployment_run_checks tool so the two can't drift.
func resolveDeploymentRunChecks(ctx context.Context, deps Deps, forge, fullName string, runID int64) (deploymentRunChecks, *statusError) {
	none := deploymentRunChecks{Checks: []dashboard.Check{}}
	owner, name, ok := splitFullName(fullName)
	if !ok || !validRepoSegment(owner) || !validRepoSegment(name) {
		return none, &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}
	if runID < 1 {
		return none, &statusError{status: http.StatusBadRequest, message: "runId must be a positive number"}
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
	run, shown, ok := deployedRun(followedRows(ctx, deps, deps.Service.Get()), forge, fullName, runID)
	if !ok {
		return none, &statusError{status: http.StatusNotFound, message: "no environment of that repository shows that run"}
	}
	none.Run = &shown

	key := newRunChecksKey(forge, fullName, run)
	if deps.runChecks != nil {
		if checks, ok := deps.runChecks.get(key, time.Now()); ok {
			none.Checks = checks

			return none, nil
		}
	}
	checks, reason, serr := readRunChecks(ctx, reader, src, owner, name, run, "")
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

// deployedRun finds runID among the environments of one followed repository.
// The run counts as over unless a deployment of it hasn't finished; its times
// are the newest of its deployments', so a later one reads the jobs again.
func deployedRun(rows []dashboard.MainBranch, forge, fullName string, runID int64) (dashboard.ScheduleRun, deploymentRun, bool) {
	run := dashboard.ScheduleRun{ID: runID, Status: dashboard.ScheduleRunSuccess}
	var shown deploymentRun
	found, unfinished := false, false
	for _, env := range environmentsOf(rows, forge, fullName) {
		for _, d := range deploymentsOf(env) {
			if d.RunID != runID {
				continue
			}
			found = true
			shown = deploymentRun{ID: runID, URL: d.RunURL, Commit: d.FullSHA}
			if d.At != nil && d.At.After(run.FinishedAt) {
				run.StartedAt, run.FinishedAt = *d.At, *d.At
			}
		}
		unfinished = unfinished || (env.Attempt != nil && env.Attempt.RunID == runID)
	}
	if unfinished {
		run.Status, run.FinishedAt = dashboard.ScheduleRunRunning, time.Time{}
	}

	return run, shown, found
}

// environmentsOf is one repository's environments, none when it has no row.
func environmentsOf(rows []dashboard.MainBranch, forge, fullName string) []dashboard.Environment {
	for _, row := range rows {
		if string(row.Forge) == forge && row.FullName == fullName && row.Environments != nil {
			return row.Environments.Items
		}
	}

	return nil
}

// deploymentsOf is every deployment an environment shows.
func deploymentsOf(env dashboard.Environment) []dashboard.Deployment {
	shown := make([]dashboard.Deployment, 0, 3)
	if env.Live != nil {
		shown = append(shown, *env.Live)
	}
	if env.Finished != nil {
		shown = append(shown, env.Finished.Deployment)
	}
	if env.Attempt != nil {
		shown = append(shown, env.Attempt.Deployment)
	}

	return shown
}

// handleDeploymentRunChecks serves resolveDeploymentRunChecks over HTTP,
// fetched on demand like a job's log.
func handleDeploymentRunChecks(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		runID, err := strconv.ParseInt(q.Get("runId"), 10, 64)
		if err != nil {
			runID = 0
		}
		checks, serr := resolveDeploymentRunChecks(r.Context(), deps, q.Get("forge"), q.Get("fullName"), runID)
		if serr != nil {
			serr.write(w, r)

			return
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, checks)
	}
}
