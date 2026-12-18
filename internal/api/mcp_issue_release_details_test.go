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

func TestMCP_GetIssueAndReleaseDetails_RefuseBadInput(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &fakeIssueDetailerSource{forge: dashboard.ForgeGitHub, details: sampleIssueDetails()})
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	for name, call := range map[string]mcp.CallToolParams{
		"issue unknown forge":        {Name: "get_issue_details", Arguments: map[string]any{"forge": "gitlab", "fullName": "a/b", "number": 1}},
		"issue malformed fullName":   {Name: "get_issue_details", Arguments: map[string]any{"forge": "github", "fullName": "nope", "number": 1}},
		"issue number not integer":   {Name: "get_issue_details", Arguments: map[string]any{"forge": "github", "fullName": "a/b", "number": "abc"}},
		"release unknown forge":      {Name: "get_release_details", Arguments: map[string]any{"forge": "gitlab", "fullName": "a/b", "tag": "v1"}},
		"release malformed fullName": {Name: "get_release_details", Arguments: map[string]any{"forge": "github", "fullName": "nope", "tag": "v1"}},
		"release empty tag":          {Name: "get_release_details", Arguments: map[string]any{"forge": "github", "fullName": "a/b", "tag": ""}},
	} {
		t.Run(name, func(t *testing.T) {
			result, err := session.CallTool(t.Context(), &call)

			refused := err != nil || (result != nil && result.IsError)
			assert.True(t, refused, "the tool should refuse as the endpoint answers an error")
		})
	}
}
