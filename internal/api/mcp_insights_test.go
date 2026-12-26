package api_test

import (
	"encoding/json"
	"io"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// toolAndEndpointAgree calls a tool and GETs path, and asserts both answer the
// same JSON. readAt is stamped per read, so it is left out.
func toolAndEndpointAgree(t *testing.T, srvURL string, cookie *http.Cookie, name string, args map[string]any, path string) {
	t.Helper()

	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
	require.NoError(t, err)
	require.False(t, result.IsError, "%v", result.Content)
	got, ok := plainStructured(t, result).(map[string]any)
	require.True(t, ok, "the tool result is an object")

	req, err := http.NewRequest(http.MethodGet, srvURL+path, nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	var want map[string]any
	require.NoError(t, json.Unmarshal(body, &want))

	delete(want, "readAt")
	delete(got, "readAt")
	assert.Equal(t, want, got)
}

func TestMCP_ListClosedIssues_ReturnsTheSameJSONAsTheHTTPEndpoint(t *testing.T) {
	t.Parallel()

	srvURL, cookie := closedIssuesServer(t, ledgerWithOneClose(dashboard.ForgeGitHub, dashboard.CloseNotPlanned))

	toolAndEndpointAgree(t, srvURL, cookie, "list_closed_issues", nil, "/api/v1/issues/closed")
}

func TestMCP_ListClosedPullRequests_ReturnsTheSameJSONAsTheHTTPEndpoint(t *testing.T) {
	t.Parallel()

	var ledger dashboard.ClosedPullRequests
	ledger.Record(ledgeredPull("alrayyes/a", 1))
	srvURL, cookie := closedPullsServer(t, &ledger, "alrayyes/a")

	toolAndEndpointAgree(t, srvURL, cookie, "list_closed_pull_requests", nil, closedPullsPath)
}

func TestMCP_GetMilestoneIssues_ReturnsTheSameJSONAsTheHTTPEndpoint(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{
		forge: dashboard.ForgeGitHub, read: sampleMilestoneRead(),
		prs: []dashboard.PullRequest{openPR(10, []int{1}, nil, nil)},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	toolAndEndpointAgree(t, srvURL, cookie, "get_milestone_issues",
		map[string]any{"forge": "github", "fullName": "alrayyes/a", "number": 3},
		"/api/v1/milestones/github/alrayyes/a/3/issues")
	assert.Equal(t, 30, source.lastLimit, "the default page size")
	assert.Equal(t, dashboard.MilestoneIssuesAll, source.lastState, "all unless asked")
}

func TestMCP_GetMilestoneIssues_PassesTheStateCursorAndLimitOn(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_milestone_issues", Arguments: map[string]any{
		"forge": "github", "fullName": "alrayyes/a", "number": 3, "state": "closed", "cursor": "closed:abc", "limit": 5,
	}})
	require.NoError(t, err)
	require.False(t, result.IsError, "%v", result.Content)

	assert.Equal(t, dashboard.MilestoneIssuesClosed, source.lastState)
	assert.Equal(t, "abc", source.lastCursor)
	assert.Equal(t, 5, source.lastLimit)
}

func TestMCP_GetMilestoneIssues_BadInput_IsRefused(t *testing.T) {
	t.Parallel()

	source := &fakeMilestoneSource{forge: dashboard.ForgeGitHub, read: sampleMilestoneRead()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))
	args := func(key string, value any) map[string]any {
		a := map[string]any{"forge": "github", "fullName": "alrayyes/a", "number": 3}
		a[key] = value

		return a
	}

	refusedByTool(t, session, "get_milestone_issues", args("number", 0), "number must be a positive integer")
	refusedByTool(t, session, "get_milestone_issues", args("limit", 0), "limit must be an integer")
	refusedByTool(t, session, "get_milestone_issues", args("state", "merged"), "state must be open, closed or all")
	refusedByTool(t, session, "get_milestone_issues", args("cursor", "nonsense"), "cursor")
	assert.Zero(t, source.reads, "nothing was asked of the forge")
}
