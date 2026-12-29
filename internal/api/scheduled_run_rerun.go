package api

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// scheduledRerunRequest is the body of POST
// /api/v1/scheduled-workflows/rerun-checks, and rerun_scheduled_run_checks's
// argument shape. It carries no run id: that comes from what is stored.
type scheduledRerunRequest struct {
	Forge    string `json:"forge" jsonschema:"the forge the repository lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
	Workflow string `json:"workflow" jsonschema:"the workflow's file name, from a scheduled failure or get_scheduled_workflows"`
}

// handleScheduledRunRerunChecks asks the forge to rerun the failed jobs of the
// failed scheduled run kept for one workflow. It answers 204 once the forge has
// queued them, and 409 with the reason, without asking the forge, for a run it
// already knows can't be rerun.
func handleScheduledRunRerunChecks(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		req, owner, name, ok := readScheduledRerun(w, r)
		if !ok {
			return
		}
		src, _, ok := forgeSource(w, r, deps, req.Forge)
		if !ok {
			return
		}
		rerunner, ok := capabilityOf[dashboard.ScheduledRunRerunner](w, src, req.Forge, "doesn't support rerunning a scheduled run")
		if !ok {
			return
		}
		rerun, serr := keptScheduledRerun(r.Context(), deps, req)
		if serr != nil {
			serr.write(w, r)

			return
		}
		if !rerun.Available {
			code := string(scheduledRerunActionCode(rerun.Code))
			writeJSON(w, http.StatusConflict, actionErrorBody{Error: rerun.Reason, Code: code, Message: rerun.Reason})

			return
		}

		err := rerunner.RerunScheduledRun(r.Context(), owner, name, rerun.RunID)
		recordForgeWrite(r.Context(), deps, forgeWrite{operation: string(dashboard.PullRequestActionRerunBranchChecks), forge: req.Forge, repo: req.FullName, err: err})
		if err != nil {
			slog.Warn("scheduled run rerun failed", "forge", req.Forge, "repo", req.FullName, "run", rerun.RunID, "error", err)
			writeActionRefusal(r.Context(), w, nil, dashboard.PullRequestActionRerunBranchChecks, owner, name, 0, err)

			return
		}

		if deps.runChecks != nil {
			deps.runChecks.drop(req.Forge, req.FullName, rerun.RunID)
		}

		w.WriteHeader(http.StatusNoContent)
	}
}

// readScheduledRerun decodes and checks the request, answering it when it
// can't be used.
func readScheduledRerun(w http.ResponseWriter, r *http.Request) (req scheduledRerunRequest, owner, name string, ok bool) {
	if !decodeActionBody(w, r, &req) || overBound(w, bound{"fullName", req.FullName, maxRepoFullNameLen}, bound{"workflow", req.Workflow, maxWorkflowFileLen}) {
		return req, "", "", false
	}
	owner, name, ok = splitFullName(req.FullName)
	if !ok || !validRepoSegment(owner) || !validRepoSegment(name) {
		writeJSON(w, http.StatusBadRequest, errorBody(`fullName must be "owner/repo"`))

		return req, "", "", false
	}
	if req.Workflow == "" {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("workflow", "workflow is required"))

		return req, "", "", false
	}

	return req, owner, name, true
}

// keptScheduledRerun finds the failed run kept for the workflow of a tracked
// repository, and says whether it can be rerun.
func keptScheduledRerun(ctx context.Context, deps Deps, req scheduledRerunRequest) (dashboard.ScheduledRerun, *statusError) {
	var none dashboard.ScheduledRerun
	if serr := checkJobTracked(ctx, deps, req.Forge, req.FullName); serr != nil {
		return none, serr
	}
	run, serr := failedScheduledRun(ctx, deps.SettingsStore, req.Forge, req.FullName, req.Workflow)
	if serr != nil {
		return none, serr
	}
	workflows, err := deps.SettingsStore.WorkflowSchedules(ctx)
	if err != nil {
		return none, &statusError{status: http.StatusInternalServerError, message: errCouldNotLoadSchedules.Error(), cause: err}
	}

	return dashboard.ScheduledRerunOf(run, scheduledTurnedOff(workflows, run), deps.Service.Get().Forges, time.Now()), nil
}

// scheduledRerunActionCode is the action refusal code for why a run can't be
// rerun.
func scheduledRerunActionCode(code dashboard.ScheduledRerunCode) dashboard.ActionCode {
	switch code {
	case dashboard.ScheduledRerunForgeUnreachable:
		return dashboard.ActionForgeUnreachable
	case dashboard.ScheduledRerunRateLimited:
		return dashboard.ActionRateLimited
	default:
		return dashboard.ActionRerunUnsupported
	}
}

// addScheduledRerunTool registers rerun_scheduled_run_checks.
func addScheduledRerunTool(server *mcp.Server, deps Deps) {
	addActionTool[scheduledRerunRequest](server, writeTool("rerun_scheduled_run_checks", false,
		"Rerun the failed jobs of a failed scheduled run, named by its repository and "+
			"workflow file. Only the newest failed run the dashboard holds is rerun. "+
			"rerun on a scheduled failure, or on a workflow in get_scheduled_workflows, "+
			"says beforehand whether it can be, and why not: a GitHub run over 30 days "+
			"old, a workflow that is turned off, Forgejo below 17, or a forge that is "+
			"unreachable or rate limited. A connection that lacks the permission to "+
			"rerun is only found out by calling, which answers permission."),
		handleScheduledRunRerunChecks(deps))
}
