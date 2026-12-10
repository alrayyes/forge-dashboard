package api_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func getMergeState(t *testing.T, srvURL string, cookie *http.Cookie, forge, fullName, number string) *http.Response {
	t.Helper()
	q := url.Values{"forge": {forge}, "fullName": {fullName}, "number": {number}}
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/pull-requests/merge-state?"+q.Encode(), nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)

	return resp
}

func TestMergeState_NoWaitChip_ExplainsInsteadOfAnEmptyBody(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	resp := getMergeState(t, srv.URL, cookie, "github", "a/b", "3")
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusOK, resp.StatusCode)
	var body map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
	assert.Equal(t, false, body["held"])
	assert.Contains(t, body["explanation"], "not waiting")
}

func TestMergeState_BadNumber_IsRefused(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	resp := getMergeState(t, srv.URL, cookie, "github", "a/b", "x")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestMCP_GetPullRequestMergeState_IsReadOnlyAndMatchesTheHTTPBody(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	session := connectMCP(t, srv.URL, createAPIToken(t, srv.URL, cookie))

	tools, err := session.ListTools(t.Context(), nil)
	require.NoError(t, err)
	var found *mcp.Tool
	for _, tool := range tools.Tools {
		if tool.Name == "get_pull_request_merge_state" {
			found = tool
		}
	}
	require.NotNil(t, found)
	require.NotNil(t, found.Annotations)
	assert.True(t, found.Annotations.ReadOnlyHint)

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name:      "get_pull_request_merge_state",
		Arguments: map[string]any{"forge": "github", "fullName": "a/b", "number": 3},
	})
	require.NoError(t, err)
	require.False(t, result.IsError)

	resp := getMergeState(t, srv.URL, cookie, "github", "a/b", "3")
	defer func() { _ = resp.Body.Close() }()
	var httpBody map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&httpBody))
	assert.Equal(t, httpBody, plainStructured(t, result))
}
