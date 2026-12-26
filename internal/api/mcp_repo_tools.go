package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// repoRefInput is the argument shape of the tools that act on one repository.
type repoRefInput struct {
	Forge    string `json:"forge" jsonschema:"the forge the repository lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
}

// ignoreRepoInput is ignore_repo's argument shape, the body of
// POST /api/v1/repos/ignore.
type ignoreRepoInput struct {
	Forge    string `json:"forge" jsonschema:"the forge the repository lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
	PRs      bool   `json:"prs" jsonschema:"true to hide the repository's pull requests"`
	Issues   bool   `json:"issues" jsonschema:"true to hide the repository's issues"`
}

// refreshDashboardInput is refresh_dashboard's argument shape, the body of
// POST /api/v1/dashboard/refresh.
type refreshDashboardInput struct {
	Reread bool `json:"reread,omitempty" jsonschema:"true to also read cached advisories and branch rules again, which costs more forge calls"`
}

// refreshDashboardResult is what refresh_dashboard answers. The board is left
// to get_dashboard.
type refreshDashboardResult struct {
	Refreshed         bool `json:"refreshed" jsonschema:"false when the cooldown or a first load still running meant nothing was fetched"`
	RetryAfterSeconds int  `json:"retryAfterSeconds,omitempty" jsonschema:"how long to wait before a refresh will fetch"`
}

// addRepoTools registers the per repository settings tools and
// refresh_dashboard.
func addRepoTools(server *mcp.Server, deps Deps) {
	addActionTool[ignoreRepoInput](server, writeTool("ignore_repo", false,
		"Hide a repository's pull requests, issues or both from this app's board. This "+
			"changes only this app's settings, never the forge. A second call replaces the "+
			"first's choice."),
		handleRepoIgnore(deps))
	addActionTool[repoRefInput](server, writeTool("unignore_repo", false,
		"Show a repository that ignore_repo hid again. This changes only this app's settings."),
		handleRepoUnignore(deps))

	// Turning one of these on lets the server write to the forge on its own.
	for _, t := range []struct {
		name, description string
		handler           http.Handler
	}{
		{
			"enable_auto_update_branch",
			"Keep one repository's pull request branches up to date with their base. The " +
				"server then writes to the forge on its own. set_repo_default sets what " +
				"repositories with no choice of their own follow.",
			handleAutoUpdateBranchEnable(deps),
		},
		{
			"disable_auto_update_branch",
			"Stop keeping one repository's pull request branches up to date, whatever the " +
				"default says.",
			handleAutoUpdateBranchDisable(deps),
		},
		{
			"enable_rebase_bots",
			"Ask the dependency bots of one repository to rebase their pull requests when " +
				"they fall behind. The server then writes to the forge on its own.",
			handleRebaseBotsEnable(deps),
		},
		{
			"disable_rebase_bots",
			"Stop asking one repository's dependency bots to rebase, whatever the default says.",
			handleRebaseBotsDisable(deps),
		},
	} {
		addActionTool[repoRefInput](server, writeTool(t.name, false, t.description), t.handler)
	}

	mcp.AddTool(server, writeTool("refresh_dashboard", false,
		"Fetch the board from the forges now instead of waiting for the next refresh. This "+
			"spends forge request budget and has a cooldown. Read the result with get_dashboard."),
		refreshDashboardHandler(deps))
}

func refreshDashboardHandler(deps Deps) mcp.ToolHandlerFor[refreshDashboardInput, refreshDashboardResult] {
	h := handleDashboardRefresh(deps)

	return func(ctx context.Context, _ *mcp.CallToolRequest, input refreshDashboardInput) (*mcp.CallToolResult, refreshDashboardResult, error) {
		var out refreshDashboardResult
		res, err := runActionHandler(ctx, h, input, nil)
		if err != nil {
			return nil, out, err
		}
		wait := res.Header().Get("Retry-After")
		if wait == "" {
			out.Refreshed = true

			return nil, out, nil
		}
		if err := json.Unmarshal([]byte(wait), &out.RetryAfterSeconds); err != nil {
			return nil, out, fmt.Errorf("read the wait: %w", err)
		}

		return nil, out, nil
	}
}
