package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The issue tools run the handlers of POST /api/v1/issues/*, so these tests pin
// the wiring and the refusals; issue_actions_test.go holds the behaviour.

// callTool calls name on the server at srvURL with session's own API token.
func callTool(t *testing.T, session *mcp.ClientSession, name string, args map[string]any) *mcp.CallToolResult {
	t.Helper()

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
	require.NoError(t, err)

	return result
}

// findTool is the served tool called name.
func findTool(t *testing.T, session *mcp.ClientSession, name string) *mcp.Tool {
	t.Helper()

	list, err := session.ListTools(t.Context(), nil)
	require.NoError(t, err)
	for _, tool := range list.Tools {
		if tool.Name == name {
			return tool
		}
	}
	require.Failf(t, "no such tool", "%s is not served", name)

	return nil
}

// assertDestructive checks the hint each tool gives. Unset would read as
// destructive, so every write tool says which it is.
func assertDestructive(t *testing.T, session *mcp.ClientSession, want map[string]bool) {
	t.Helper()

	for name, destructive := range want {
		tool := findTool(t, session, name)
		require.NotNil(t, tool.Annotations, name)
		require.NotNil(t, tool.Annotations.DestructiveHint, name)
		assert.Equal(t, destructive, *tool.Annotations.DestructiveHint, name)
		assert.False(t, tool.Annotations.ReadOnlyHint, name)
	}
}

func issueToolSession(t *testing.T, source *fakeIssueActionsSource) *mcp.ClientSession {
	t.Helper()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	return connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))
}

func TestMCP_IssueTools_CallTheForge(t *testing.T) {
	t.Parallel()

	for tool, want := range map[string]string{
		"close_issue":      "close alrayyes/tempus-fugit#12",
		"reopen_issue":     "reopen alrayyes/tempus-fugit#12",
		"comment_on_issue": "comment alrayyes/tempus-fugit#12",
	} {
		t.Run(tool, func(t *testing.T) {
			t.Parallel()

			source := &fakeIssueActionsSource{forge: dashboard.ForgeGitHub}
			args := issuePayload(nil)
			if tool == "comment_on_issue" {
				args["body"] = "Noted."
			}

			result := callTool(t, issueToolSession(t, source), tool, args)

			require.False(t, result.IsError, "%v", result.Content)
			assert.Equal(t, []string{want}, source.calls)
		})
	}
}

func TestMCP_IssueTools_RefuseAndAskTheForgeNothing(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		tool, want string
		args       map[string]any
	}{
		{"close_issue", "reason must be", issuePayload(map[string]any{"reason": "bored"})},
		{"reopen_issue", "fullName must be", issuePayload(map[string]any{"fullName": "nope"})},
		{"comment_on_issue", "body must not be empty", issuePayload(map[string]any{"body": "  "})},
	} {
		t.Run(tc.tool, func(t *testing.T) {
			t.Parallel()

			source := &fakeIssueActionsSource{forge: dashboard.ForgeGitHub}

			result := callTool(t, issueToolSession(t, source), tc.tool, tc.args)

			require.True(t, result.IsError)
			assert.Contains(t, toolText(t, result), tc.want)
			assert.Empty(t, source.calls)
		})
	}
}

// decodeRefusal is the endpoint's refusal as a tool should report it.
func decodeRefusal(t *testing.T, resp *http.Response) string {
	t.Helper()

	var body struct{ Code, Error string }
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
	require.NotEmpty(t, body.Code)

	return body.Code + ": " + body.Error
}

func TestMCP_CloseIssue_AForgeRefusalKeepsTheEndpointsCode(t *testing.T) {
	t.Parallel()

	source := &fakeIssueActionsSource{
		forge: dashboard.ForgeGitHub,
		err:   &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: assert.AnError},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	resp := postIssueAction(t, srvURL, cookie, "close", issuePayload(nil))
	defer func() { _ = resp.Body.Close() }()
	want := decodeRefusal(t, resp)

	result := callTool(t, connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie)), "close_issue", issuePayload(nil))

	require.True(t, result.IsError)
	assert.Equal(t, want, toolText(t, result))
}

func TestMCP_IssueTools_SayWhichAreDestructive(t *testing.T) {
	t.Parallel()

	session := issueToolSession(t, &fakeIssueActionsSource{forge: dashboard.ForgeGitHub})

	assertDestructive(t, session, map[string]bool{
		"close_issue": true, "reopen_issue": false, "comment_on_issue": false,
	})
}
