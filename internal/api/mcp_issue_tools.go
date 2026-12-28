package api

import "github.com/modelcontextprotocol/go-sdk/mcp"

// closeIssueInput is close_issue's argument shape, the body of
// POST /api/v1/issues/close.
type closeIssueInput struct {
	Forge    string `json:"forge" jsonschema:"the forge the issue lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
	Number   int    `json:"number" jsonschema:"the issue number"`
	Reason   string `json:"reason,omitempty" jsonschema:"completed or not_planned, GitHub only; omit it on Forgejo"`
}

// commentOnIssueInput is comment_on_issue's argument shape, the body of
// POST /api/v1/issues/comment.
type commentOnIssueInput struct {
	Forge    string `json:"forge" jsonschema:"the forge the issue lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
	Number   int    `json:"number" jsonschema:"the issue number"`
	Body     string `json:"body" jsonschema:"the comment, in Markdown"`
}

// addIssueActionTools registers close_issue, reopen_issue and comment_on_issue.
func addIssueActionTools(server *mcp.Server, deps Deps) {
	addActionTool[closeIssueInput](server, writeTool("close_issue", true,
		"Close an issue on the forge, with a reason where the forge records one. This writes "+
			"to the forge; reopen_issue undoes it. It does not post a comment: call "+
			"comment_on_issue first if you have one. Take forge, fullName and number from get_dashboard."),
		handleIssueClose(deps))
	addActionTool[getIssueDetailsInput](server, writeTool("reopen_issue", false,
		"Reopen a closed issue on the forge. This writes to the forge."),
		handleIssueReopen(deps))
	addActionTool[commentOnIssueInput](server, writeTool("comment_on_issue", false,
		"Post a comment on an issue, as the account the saved token belongs to. This writes "+
			"to the forge and is not idempotent: a repeat call posts the comment again, so "+
			"check get_issue_details before retrying."),
		handleIssueComment(deps))
}
