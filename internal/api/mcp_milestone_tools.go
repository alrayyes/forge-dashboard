package api

import "github.com/modelcontextprotocol/go-sdk/mcp"

// milestoneStateInput is the argument shape of close_milestone and
// reopen_milestone, the body of POST /api/v1/milestones/close and reopen.
type milestoneStateInput struct {
	Forge    string `json:"forge" jsonschema:"the forge the milestone lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
	Number   int    `json:"number" jsonschema:"the milestone number, as list_milestones gives it"`
}

// addMilestoneActionTools registers close_milestone and reopen_milestone.
func addMilestoneActionTools(server *mcp.Server, deps Deps) {
	addActionTool[milestoneStateInput](server, writeTool("close_milestone", true,
		"Close a milestone on the forge. This writes to the forge; reopen_milestone undoes it. "+
			"Open issues stay open and stay in the milestone, and list_milestones' openCount "+
			"says how many there are: check it first. Take forge, repo (as fullName) and number "+
			"from list_milestones."),
		handleMilestoneClose(deps))
	addActionTool[milestoneStateInput](server, writeTool("reopen_milestone", false,
		"Reopen a closed milestone on the forge. This writes to the forge. Take forge, repo "+
			"(as fullName) and number from list_milestones with state=closed."),
		handleMilestoneReopen(deps))
}
