package api

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// Bounds on a request to run a workflow: git's own limit on a ref name and a
// file name, and far more inputs than either forge takes.
const (
	maxWorkflowRefLen  = 255
	maxWorkflowFileLen = 255
	maxWorkflowInputs  = 100
)

// runnableWorkflowsResponse matches components.schemas.RunnableWorkflows.
type runnableWorkflowsResponse struct {
	Workflows []dashboard.RunnableWorkflow `json:"workflows"`
	// CanRun is false only when the connection is known to lack the
	// permission to start a run, and Reason then says which.
	CanRun bool   `json:"canRun"`
	Reason string `json:"reason,omitempty"`
}

// runWorkflowRequest matches components.schemas.RunWorkflowRequest.
type runWorkflowRequest struct {
	Forge    string            `json:"forge"`
	FullName string            `json:"fullName"`
	Workflow string            `json:"workflow"`
	Ref      string            `json:"ref"`
	Inputs   map[string]string `json:"inputs"`
}

const untrackedMessage = "That repository isn't tracked by the dashboard."

// workflowRunner is the source that runs forge's workflows.
func workflowRunner(ctx context.Context, deps Deps, forge string) (dashboard.Source, dashboard.WorkflowRunner, *statusError) {
	src, _, serr := lookupForgeSource(ctx, deps, forge)
	if serr != nil {
		return nil, nil, serr
	}
	runner, serr := capabilityFor[dashboard.WorkflowRunner](src, forge, "doesn't support running a workflow")
	if serr != nil {
		return nil, nil, serr
	}

	return src, runner, nil
}

// resolveRunnableWorkflows is what GET /api/v1/workflows and the
// list_runnable_workflows tool answer with.
func resolveRunnableWorkflows(ctx context.Context, deps Deps, forge, fullName, ref string) (runnableWorkflowsResponse, *statusError) {
	none := runnableWorkflowsResponse{}
	owner, name, ok := splitFullName(fullName)
	if !ok || len(fullName) > maxRepoFullNameLen {
		return none, &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}
	if len(ref) > maxWorkflowRefLen {
		return none, &statusError{status: http.StatusBadRequest, message: "ref is too long"}
	}
	src, runner, serr := workflowRunner(ctx, deps, forge)
	if serr != nil {
		return none, serr
	}
	if !trackedRepository(ctx, deps, forge, fullName) {
		return none, &statusError{status: http.StatusNotFound, message: untrackedMessage}
	}
	workflows, err := runner.ListRunnableWorkflows(ctx, owner, name, ref)
	if err != nil {
		warnReadFailed("workflow list failed", src, owner, name, "forge", forge, "repo", fullName, "error", redactURLs(err))

		return none, forgeReadErrorFor(ctx, deps, src, owner, name, err)
	}

	canRun, reason := runPermission(ctx, deps, src, owner, name)

	return runnableWorkflowsResponse{Workflows: workflows, CanRun: canRun, Reason: reason}, nil
}

// runPermission says whether the connection can start a run in owner/name, and
// why not. It answers no only for a GitHub App installation known to lack the
// permission: anything unknown is left for the forge to refuse. It shares the
// kept answer of grantedToInstallation, so it asks GitHub at most once a window.
// A Forgejo board only holds repositories the token can push to.
func runPermission(ctx context.Context, deps Deps, src dashboard.Source, owner, name string) (bool, string) {
	r, ok := src.(routedSource)
	if !ok {
		return true, ""
	}
	id, account, learned := r.RouteOf(owner, name)
	if !learned || id == 0 {
		return true, ""
	}
	granted, known := grantedToInstallation(ctx, deps, id)
	if !known {
		return true, ""
	}

	for _, p := range missingAppPermissions(granted) {
		if p.Name != "actions" {
			continue
		}
		who := "The GitHub App installation"
		if login := installationAccount(ctx, deps, id, account); login != "" {
			who = "The " + login + " installation"
		}

		return false, fmt.Sprintf("%s is missing %s. Accept the permissions on GitHub.", who, permissionSentence(p))
	}

	return true, ""
}

func handleRunnableWorkflows(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		res, serr := resolveRunnableWorkflows(r.Context(), deps, q.Get("forge"), q.Get("fullName"), q.Get("ref"))
		if serr != nil {
			serr.write(w, r)

			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

// invalid says which field of req can't be sent to a forge, and why.
func (req runWorkflowRequest) invalid() (field, message string) {
	switch {
	case len(req.Workflow) > maxWorkflowFileLen || !dashboard.IsWorkflowFile(req.Workflow):
		return "workflow", "workflow must be a workflow's file name, ending in .yml or .yaml"
	case req.Ref == "" || len(req.Ref) > maxWorkflowRefLen:
		return "ref", "ref must name a branch or tag"
	case len(req.Inputs) > maxWorkflowInputs:
		return "inputs", "too many inputs"
	}

	return "", ""
}

// handleRunWorkflow asks the forge to run a workflow and answers 204 once it
// has accepted. The forge checks the ref and the inputs, so no request is
// spent reading the workflow first. It is never queued for a rate-limit reset:
// by then the branch may have moved.
func handleRunWorkflow(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req runWorkflowRequest
		if !decodeActionBody(w, r, &req) {
			return
		}
		if field, message := req.invalid(); field != "" {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody(field, message))

			return
		}
		t, ok := validateActionTarget(w, pullRequestActionRequest{Forge: req.Forge, FullName: req.FullName})
		if !ok {
			return
		}
		_, runner, serr := workflowRunner(r.Context(), deps, req.Forge)
		if serr != nil {
			serr.write(w, r)

			return
		}
		if !trackedRepository(r.Context(), deps, req.Forge, req.FullName) {
			writeJSON(w, http.StatusNotFound, actionErrorBody{Error: "that repository isn't tracked", Code: string(dashboard.ActionUnknown), Message: untrackedMessage})

			return
		}

		err := runner.RunWorkflow(r.Context(), t.owner, t.name, dashboard.WorkflowDispatch{Workflow: req.Workflow, Ref: req.Ref, Inputs: req.Inputs})
		recordForgeWrite(r.Context(), deps, forgeWrite{operation: "run_workflow", forge: req.Forge, repo: req.FullName, err: err})
		if err != nil {
			slog.Warn("workflow run failed", "forge", req.Forge, "repo", req.FullName, "workflow", req.Workflow, "error", err)
			writeActionRefusal(r.Context(), w, nil, dashboard.PullRequestActionRunWorkflow, t.owner, t.name, 0, err)

			return
		}

		rereadRunning(deps, dashboard.Forge(req.Forge), req.FullName, 0)
		w.WriteHeader(http.StatusNoContent)
	}
}
