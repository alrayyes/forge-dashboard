package api

// Which API operations an MCP tool stands for (#1503). Every operationId in
// api/openapi.yaml is in exactly one of three places, which TestMCPParity_*
// checks against the spec and against what the server serves: a registered tool
// (mcpToolOperations below), an `x-mcp-excluded: <reason>` extension on the
// operation in the spec itself (sign-in ceremonies, token management, webhook
// receivers, probes, cookie-only operations), or the list of tools still to come
// (mcpPending below).

// mcpToolOperations maps each registered MCP tool to the operation it covers.
var mcpToolOperations = map[string]string{
	"get_dashboard":                 "getDashboard",
	"get_main_branches":             "getMainBranches",
	"get_check_log":                 "getCheckLog",
	"get_scheduled_run_failed_jobs": "getScheduledRunFailedJobs",
	"get_deployment_run_checks":     "getDeploymentRunChecks",
	"get_scheduled_run_checks":      "getScheduledRunChecks",
	"get_scheduled_workflows":       "getScheduledWorkflows",
	"get_repository_advisories":     "listAdvisories",
	"get_pull_request_details":      "getPullRequestDetails",
	"get_issue_details":             "getIssueDetails",
	"get_release_details":           "getReleaseDetails",
	"get_deployment_history":        "getDeploymentHistory",
	"get_scheduled_run_history":     "getScheduledRunHistory",
	"list_releases":                 "listReleases",
	"list_milestones":               "listMilestones",
	"get_pull_request_merge_state":  "getPullRequestMergeState",
	"list_queued_actions":           "listQueuedActions",
	"get_version":                   "getVersion",
	"get_forge_api_stats":           "getForgeApiStats",
	"get_actions_allowance":         "getActionsAllowance",
	"get_memory_stats":              "getMemoryStats",
	"get_webhook_fact_stats":        "getWebhookFactStats",
	"get_settings":                  "getSettingsSummary",
	"get_server_events":             "listServerEvents",
	"get_server_event_facets":       "getServerEventFacets",
	"list_closed_issues":            "listClosedIssues",
	"list_closed_pull_requests":     "listClosedPullRequests",
	"list_forge_notifications":      "listForgeNotifications",
	"get_milestone_issues":          "getMilestoneIssues",

	"set_pull_request_auto_update":   "setPullRequestAutoUpdate",
	"retry_pull_request_auto_update": "retryPullRequestAutoUpdate",
	"set_repo_default":               "setRepoDefault",
	"set_page_auto_update":           "setPageAutoUpdate",

	"request_pull_request_bot_rebase": "postPullRequestBotRebase",
	"cancel_pull_request_bot_rebase":  "cancelPullRequestBotRebase",

	"close_issue":      "closeIssue",
	"reopen_issue":     "reopenIssue",
	"close_milestone":  "closeMilestone",
	"reopen_milestone": "reopenMilestone",
	"comment_on_issue": "commentOnIssue",

	"rerun_main_branch_checks": "rerunMainBranchChecks",
	"list_runnable_workflows":  "listRunnableWorkflows",
	"run_workflow":             "runWorkflow",
	"cancel_workflow_run":      "cancelWorkflowRun",

	"queue_action":         "queueAction",
	"cancel_queued_action": "cancelQueuedAction",

	"ignore_repo":                "ignoreRepo",
	"unignore_repo":              "unignoreRepo",
	"enable_auto_update_branch":  "enableAutoUpdateBranch",
	"disable_auto_update_branch": "disableAutoUpdateBranch",
	"enable_rebase_bots":         "enableRebaseBots",
	"disable_rebase_bots":        "disableRebaseBots",
	"refresh_dashboard":          "refreshDashboard",

	"enable_pull_request_auto_merge": "enablePullRequestAutoMerge",
	"cancel_pull_request_auto_merge": "cancelPullRequestAutoMerge",
	"merge_pull_request":             "mergePullRequest",
	"close_pull_request":             "closePullRequest",
	"reopen_pull_request":            "reopenPullRequest",
	"update_pull_request_branch":     "updatePullRequestBranch",
	"rerun_scheduled_run_checks":     "rerunScheduledRunChecks",
	"rerun_pull_request_checks":      "rerunPullRequestChecks",
	"hide_pull_request":              "hidePullRequest",
	"unhide_pull_request":            "unhidePullRequest",
}

// mcpStreamTools are the tools that read a job list. The list rides the
// dashboard stream and has no HTTP operation, so there is nothing in the spec
// for them to cover.
var mcpStreamTools = []string{
	"get_main_branch_checks",
	"get_pull_request_checks",
}

// mcpPending are the operations whose tool is still to come, in small pull
// requests one resource at a time (#1503). A pull request that adds a tool moves
// its operation from here to mcpToolOperations; the parity test refuses both.
var mcpPending = []string{}
