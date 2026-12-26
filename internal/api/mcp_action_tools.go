package api

import (
	"context"
	"net/http"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// The tools here run their endpoint's own handler, as the bot rebase tools do,
// so each takes the same checks and gives the same refusal codes.

// addActionTools registers them.
func addActionTools(server *mcp.Server, deps Deps) {
	addBotRebaseTools(server, deps)
	addIssueActionTools(server, deps)
	addRunTools(server, deps)
	addQueueTools(server, deps)
	addRepoTools(server, deps)
}

// writeTool describes a tool that changes something. The hint is set either
// way, since a client reads an unset one as destructive.
func writeTool(name string, destructive bool, description string) *mcp.Tool {
	return &mcp.Tool{
		Name:        name,
		Description: description,
		Annotations: &mcp.ToolAnnotations{DestructiveHint: &destructive},
	}
}

// addActionTool registers a tool whose arguments are h's request body and whose
// answer, on success, is those arguments.
func addActionTool[In any](server *mcp.Server, tool *mcp.Tool, h http.Handler) {
	mcp.AddTool(server, tool, func(ctx context.Context, _ *mcp.CallToolRequest, input In) (*mcp.CallToolResult, In, error) {
		if err := callActionHandler(ctx, h, input); err != nil {
			var none In

			return nil, none, err
		}

		return nil, input, nil
	})
}
