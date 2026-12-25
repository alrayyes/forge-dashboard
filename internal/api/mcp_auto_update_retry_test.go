package api_test

import (
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The retry_pull_request_auto_update tool runs the endpoint's own handler, so
// this pins the wiring and that a refusal reaches the caller.

func TestMCP_RetryPullRequestAutoUpdate_ReportsTheEndpointsRefusal(t *testing.T) {
	t.Parallel()

	srvURL, cookie := updateBranchServer(t, false)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name:      "retry_pull_request_auto_update",
		Arguments: map[string]any{"forge": "github", "fullName": "alrayyes/a", "number": 1},
	})

	require.NoError(t, err)
	require.True(t, result.IsError)
	assert.Contains(t, toolText(t, result), "no failed automatic update to retry")
}
