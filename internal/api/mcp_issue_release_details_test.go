package api_test

import (
	"encoding/json"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMCP_GetIssueAndReleaseDetails_ListTheTools(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	session := connectMCP(t, srv.URL, createAPIToken(t, srv.URL, sessionCookie))

	result, err := session.ListTools(t.Context(), nil)
	require.NoError(t, err)

	byName := map[string]*mcp.Tool{}
	for _, tool := range result.Tools {
		byName[tool.Name] = tool
	}
	for _, name := range []string{"get_issue_details", "get_release_details"} {
		tool, ok := byName[name]
		require.True(t, ok, "%s is registered", name)
		for _, want := range []string{"Read-only", "on demand", "untrusted"} {
			assert.Contains(t, tool.Description, want, name)
		}
	}
}

func TestMCP_GetIssueDetails_ReturnsTheSameJSONAsTheHTTPEndpoint(t *testing.T) {
	t.Parallel()

	source := &fakeIssueDetailerSource{forge: dashboard.ForgeGitHub, details: sampleIssueDetails()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_issue_details", Arguments: map[string]any{"forge": "github", "fullName": "alrayyes/tempus-fugit", "number": 42}})
	require.NoError(t, err)
	require.False(t, result.IsError)

	resp := getIssueDetails(t, srvURL, cookie, "github", "alrayyes/tempus-fugit", 42)
	defer func() { _ = resp.Body.Close() }()
	var httpContent map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&httpContent))
	mcpContent, ok := plainStructured(t, result).(map[string]any)
	require.True(t, ok, "the tool result is an object")
	// readAt is stamped per read at one-second resolution; compare the rest.
	delete(httpContent, "readAt")
	delete(mcpContent, "readAt")
	assert.Equal(t, httpContent, mcpContent)
	assert.Equal(t, 42, source.lastNumber)
}

func TestMCP_GetReleaseDetails_ReturnsTheSameJSONAsTheHTTPEndpoint(t *testing.T) {
	t.Parallel()

	source := &fakeReleaseDetailerSource{forge: dashboard.ForgeGitHub, details: sampleReleaseDetails()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_release_details", Arguments: map[string]any{"forge": "github", "fullName": "alrayyes/tempus-fugit", "tag": "v1.2.3"}})
	require.NoError(t, err)
	require.False(t, result.IsError)

	resp := getReleaseDetails(t, srvURL, cookie, "github", "alrayyes/tempus-fugit", "v1.2.3")
	defer func() { _ = resp.Body.Close() }()
	var httpContent map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&httpContent))
	mcpContent, ok := plainStructured(t, result).(map[string]any)
	require.True(t, ok, "the tool result is an object")
	delete(httpContent, "readAt")
	delete(mcpContent, "readAt")
	assert.Equal(t, httpContent, mcpContent)
	assert.Equal(t, "v1.2.3", source.lastTag)
}

// refusedByTool asserts the tool itself answered with an error that contains
// want, and that the session didn't just fail to find the tool.
func refusedByTool(t *testing.T, session *mcp.ClientSession, name string, args map[string]any, want string) {
	t.Helper()

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		assert.NotContains(t, err.Error(), "unknown tool", "the tool is registered")
		assert.Contains(t, err.Error(), want)

		return
	}
	require.True(t, result.IsError, "the tool should refuse as the endpoint answers an error")
	require.NotEmpty(t, result.Content)
	text, ok := result.Content[0].(*mcp.TextContent)
	require.True(t, ok)
	assert.Contains(t, text.Text, want)
}

func TestMCP_GetIssueDetails_RefusesBadInput(t *testing.T) {
	t.Parallel()

	source := &fakeIssueDetailerSource{forge: dashboard.ForgeGitHub, details: sampleIssueDetails()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	refusedByTool(t, session, "get_issue_details", map[string]any{"forge": "github", "fullName": "nope", "number": 1}, `owner/repo`)
	refusedByTool(t, session, "get_issue_details", map[string]any{"forge": "gitlab", "fullName": "a/b", "number": 1}, "gitlab")
	refusedByTool(t, session, "get_issue_details", map[string]any{"forge": "github", "fullName": "a/b", "number": "abc"}, "number")
	refusedByTool(t, session, "get_issue_details", map[string]any{"forge": "github", "fullName": "a/b"}, "number")
	assert.Zero(t, source.lastNumber, "nothing reached the forge")
}

func TestMCP_GetReleaseDetails_RefusesBadInput(t *testing.T) {
	t.Parallel()

	source := &fakeReleaseDetailerSource{forge: dashboard.ForgeGitHub, details: sampleReleaseDetails()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	refusedByTool(t, session, "get_release_details", map[string]any{"forge": "github", "fullName": "nope", "tag": "v1"}, `owner/repo`)
	refusedByTool(t, session, "get_release_details", map[string]any{"forge": "gitlab", "fullName": "a/b", "tag": "v1"}, "gitlab")
	refusedByTool(t, session, "get_release_details", map[string]any{"forge": "github", "fullName": "a/b", "tag": ""}, "tag is required")
	refusedByTool(t, session, "get_release_details", map[string]any{"forge": "github", "fullName": "a/b"}, "tag")
	assert.Empty(t, source.lastTag, "nothing reached the forge")
}
