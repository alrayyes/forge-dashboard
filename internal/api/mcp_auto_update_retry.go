package api

import (
	"context"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// addRetryAutoUpdateTool registers the tool that runs POST
// /api/v1/pull-requests/auto-update/retry's own handler.
func addRetryAutoUpdateTool(server *mcp.Server, deps Deps) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "retry_pull_request_auto_update",
		Description: "Try a failed automatic branch update again now, without waiting out its " +
			"wait. This writes to the forge: it updates the pull request's branch. It returns " +
			"before the forge has answered, so read autoUpdate.failure from get_dashboard " +
			"afterwards: it is gone once the update is accepted. Refused when the pull request " +
			"has no failed automatic update. Take forge, fullName and number from get_dashboard.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input pullRequestRefInput) (*mcp.CallToolResult, pullRequestRefInput, error) {
		if err := callActionHandler(ctx, handlePullRequestAutoUpdateRetry(deps), input); err != nil {
			return nil, pullRequestRefInput{}, err
		}

		return nil, input, nil
	})
}
