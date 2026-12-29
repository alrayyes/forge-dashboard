package api

import (
	"context"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// rerunMainBranchChecksInput is rerun_main_branch_checks's argument shape, the
// body of POST /api/v1/main-branches/rerun-checks.
type rerunMainBranchChecksInput struct {
	Forge    string `json:"forge" jsonschema:"the forge the repository lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
}

// cancelWorkflowRunInput is cancel_workflow_run's argument shape, the body of
// POST /api/v1/checks/cancel-run.
type cancelWorkflowRunInput struct {
	Forge    string `json:"forge" jsonschema:"the forge the run lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
	RunID    int64  `json:"runId" jsonschema:"the workflow run's id"`
	Number   int    `json:"number,omitempty" jsonschema:"the pull request the run belongs to, if it has one"`
}

// listRunnableWorkflowsInput is list_runnable_workflows's argument shape, the
// query of GET /api/v1/workflows.
type listRunnableWorkflowsInput struct {
	Forge    string `json:"forge" jsonschema:"the forge the repository lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
	Ref      string `json:"ref,omitempty" jsonschema:"the branch or tag to read the workflows from, the default branch when left out"`
}

// runWorkflowInput is run_workflow's argument shape, the body of
// POST /api/v1/workflows/run.
type runWorkflowInput struct {
	Forge    string            `json:"forge" jsonschema:"the forge the repository lives on: github or forgejo"`
	FullName string            `json:"fullName" jsonschema:"the repository as owner/repo"`
	Workflow string            `json:"workflow" jsonschema:"the workflow's file name, from list_runnable_workflows"`
	Ref      string            `json:"ref" jsonschema:"the branch or tag to run it on"`
	Inputs   map[string]string `json:"inputs,omitempty" jsonschema:"the workflow's inputs by name, each as text"`
}

// addWorkflowTools registers list_runnable_workflows and run_workflow.
func addWorkflowTools(server *mcp.Server, deps Deps) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "list_runnable_workflows",
		Description: "List a repository's workflows that can be run by hand, with the inputs " +
			"each asks for. Read-only, and read from the forge on demand: one request on " +
			"GitHub and up to three on Forgejo, plus one for each workflow file that is new " +
			"or changed. canRun is false, with a reason, when the connection is known to " +
			"lack the permission to start a run. A repository the dashboard does not track is refused with a " +
			"not-found error.",
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true},
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input listRunnableWorkflowsInput) (*mcp.CallToolResult, runnableWorkflowsResponse, error) {
		res, serr := resolveRunnableWorkflows(ctx, deps, input.Forge, input.FullName, input.Ref)
		if serr != nil {
			return nil, runnableWorkflowsResponse{}, serr
		}

		return nil, res, nil
	})
	addActionTool[runWorkflowInput](server, writeTool("run_workflow", true,
		"Run a workflow on a branch or tag. This writes to the forge, spends CI time and may "+
			"deploy or publish, depending on the workflow. Take workflow and its inputs from "+
			"list_runnable_workflows, and give every required input."),
		handleRunWorkflow(deps))
}

// addRunTools registers rerun_main_branch_checks, rerun_scheduled_run_checks,
// cancel_workflow_run and the workflow tools.
func addRunTools(server *mcp.Server, deps Deps) {
	addScheduledRerunTool(server, deps)
	addWorkflowTools(server, deps)
	addActionTool[rerunMainBranchChecksInput](server, writeTool("rerun_main_branch_checks", false,
		"Rerun the failed checks on a repository's default branch. This writes to the forge "+
			"and spends CI time. Refused when nothing failed. Take forge and fullName from "+
			"get_main_branches."),
		handleMainBranchRerunChecks(deps))
	addActionTool[cancelWorkflowRunInput](server, writeTool("cancel_workflow_run", true,
		"Cancel a workflow run that is queued or in progress. This writes to the forge and "+
			"can't be undone. Take runId from the checks get_pull_request_checks or get_main_branch_checks list."),
		handleCancelRun(deps))
}
