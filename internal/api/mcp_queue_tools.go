package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// queueActionInput is queue_action's argument shape, the body of
// POST /api/v1/queued-actions.
type queueActionInput struct {
	Action   string `json:"action" jsonschema:"update_branch, bot_rebase, dependabot_rebase or renovate_rebase"`
	Forge    string `json:"forge" jsonschema:"the forge the pull request lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
	Number   int    `json:"number" jsonschema:"the pull request number"`
}

// cancelQueuedActionInput is cancel_queued_action's argument shape, the path of
// DELETE /api/v1/queued-actions/{id}.
type cancelQueuedActionInput struct {
	ID string `json:"id" jsonschema:"the queued action's id, from list_queued_actions"`
}

// addQueueTools registers queue_action and cancel_queued_action.
func addQueueTools(server *mcp.Server, deps Deps) {
	mcp.AddTool(server, writeTool("queue_action", false,
		"Queue a branch update or a bot rebase to run once a rate limited forge has its "+
			"budget back. Nothing is written to the forge now; the server looks at the pull "+
			"request again then, and writes to the forge without asking again. Refused with "+
			"not_rate_limited when the forge isn't limited, so act directly instead. Merge and "+
			"close can't be queued."),
		queueActionHandler(deps))
	mcp.AddTool(server, writeTool("cancel_queued_action", true,
		"Remove an action from the queue, so it never runs. Take id from list_queued_actions."),
		cancelQueuedActionHandler(deps))
}

func queueActionHandler(deps Deps) mcp.ToolHandlerFor[queueActionInput, dashboard.QueuedAction] {
	h := handleQueuedActionsCreate(deps)

	return func(ctx context.Context, _ *mcp.CallToolRequest, input queueActionInput) (*mcp.CallToolResult, dashboard.QueuedAction, error) {
		var item dashboard.QueuedAction
		res, err := runActionHandler(ctx, h, input, nil)
		if err != nil {
			return nil, item, err
		}
		if err := json.Unmarshal(res.Bytes(), &item); err != nil {
			return nil, item, fmt.Errorf("decode the queued action: %w", err)
		}

		return nil, item, nil
	}
}

func cancelQueuedActionHandler(deps Deps) mcp.ToolHandlerFor[cancelQueuedActionInput, cancelQueuedActionInput] {
	h := handleQueuedActionsCancel(deps)

	return func(ctx context.Context, _ *mcp.CallToolRequest, input cancelQueuedActionInput) (*mcp.CallToolResult, cancelQueuedActionInput, error) {
		setID := func(r *http.Request) { r.SetPathValue("id", input.ID) }
		if _, err := runActionHandler(ctx, h, input, setID); err != nil {
			return nil, cancelQueuedActionInput{}, err
		}

		return nil, input, nil
	}
}
