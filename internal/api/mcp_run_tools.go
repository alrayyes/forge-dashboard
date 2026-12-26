package api

import "github.com/modelcontextprotocol/go-sdk/mcp"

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

// addRunTools registers rerun_main_branch_checks and cancel_workflow_run.
func addRunTools(server *mcp.Server, deps Deps) {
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
