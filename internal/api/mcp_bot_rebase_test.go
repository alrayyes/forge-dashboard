package api_test

import (
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The two bot rebase tools run the same handlers as
// POST /api/v1/pull-requests/bot-rebase and .../cancel, so these tests pin the
// wiring and that a refusal keeps the endpoint's code;
// pull_request_bot_rebase_test.go holds the behaviour behind both.

// callBotTool calls name as the signed-in user on a board holding one pull
// request by author, and returns the answer with what reached the forge.
func callBotTool(t *testing.T, author, name string, args map[string]any) (*mcp.CallToolResult, botOutcome) {
	t.Helper()

	srv, cookie, src := botCallsBoard(t, humanPR(author))
	session := connectMCP(t, srv.URL, createAPIToken(t, srv.URL, cookie))
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
	require.NoError(t, err)

	return result, botOutcome{Comments: src.comments.Load(), Labels: src.labels.Load()}
}

func TestMCP_RequestBotRebase_ADependabotRecreateIsOneComment(t *testing.T) {
	t.Parallel()

	result, got := callBotTool(t, "dependabot[bot]", "request_pull_request_bot_rebase", botRebasePayload("recreate"))

	require.False(t, result.IsError, "%v", result.Content)
	assert.Equal(t, botOutcome{Comments: 1}, got)
}

func TestMCP_RequestBotRebase_ARenovateRebaseIsTheRebaseLabel(t *testing.T) {
	t.Parallel()

	result, got := callBotTool(t, "renovate[bot]", "request_pull_request_bot_rebase", botRebasePayload("rebase"))

	require.False(t, result.IsError, "%v", result.Content)
	assert.Equal(t, botOutcome{Labels: 1}, got)
}

func TestMCP_BotRebaseTools_RefuseWithTheEndpointsCodeAndAskTheForgeNothing(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, author, tool, code string
		args                     map[string]any
	}{
		{"a person's pull request", "alice", "request_pull_request_bot_rebase", "not_mergeable", botRebasePayload("rebase")},
		{"renovate has no recreate", "renovate[bot]", "request_pull_request_bot_rebase", "unsupported", botRebasePayload("recreate")},
		{"a dependabot comment can't be unsent", "dependabot[bot]", "cancel_pull_request_bot_rebase", "unsupported", botCancelPayload()},
		{"nothing asked of renovate", "renovate[bot]", "cancel_pull_request_bot_rebase", "not_mergeable", botCancelPayload()},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			result, got := callBotTool(t, tc.author, tc.tool, tc.args)

			require.True(t, result.IsError)
			assert.Contains(t, toolText(t, result), tc.code+": ")
			assert.Equal(t, botOutcome{}, got)
		})
	}
}
