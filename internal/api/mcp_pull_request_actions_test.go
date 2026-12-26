package api_test

import (
	"context"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The pull request action tools run the endpoints' own handlers, so these
// tests pin the wiring, the answers and that a refusal keeps the endpoint's
// code. The behaviour behind each is held by the endpoints' own tests.

// actionSource lists one pull request and records the writes it is asked for.
// writeErr, when set, is what the forge answers, and the pull request then
// reads as merged.
type actionSource struct {
	fakeConfiguredSource

	writeErr error

	mu     sync.Mutex
	writes []string
}

func (s *actionSource) write(name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.writes = append(s.writes, name)

	return s.writeErr
}

func (s *actionSource) written() []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]string(nil), s.writes...)
}

func (s *actionSource) EnableAutoMerge(context.Context, string, string, int) error {
	return s.write("auto_merge")
}

func (s *actionSource) DisableAutoMerge(context.Context, string, string, int) error {
	return s.write("cancel_auto_merge")
}

func (s *actionSource) MergePullRequest(_ context.Context, _, _ string, _ int, head string) error {
	return s.write("merge@" + head)
}

func (s *actionSource) DeletePullRequestBranch(context.Context, string, string, int) dashboard.BranchDeletion {
	_ = s.write("delete_branch")

	return dashboard.BranchDeletion{Outcome: dashboard.BranchDeleted}
}

func (s *actionSource) ClosePullRequest(context.Context, string, string, int) error {
	return s.write("close")
}

func (s *actionSource) ReopenPullRequest(context.Context, string, string, int) error {
	return s.write("reopen")
}

func (s *actionSource) UpdateBranch(context.Context, string, string, int) (bool, error) {
	return true, s.write("update_branch")
}

func (s *actionSource) RerunFailedChecks(context.Context, string, string, int) error {
	return s.write("rerun")
}

func (s *actionSource) ReadPullRequestState(context.Context, string, string, int) (dashboard.PullRequestState, error) {
	return dashboard.PullRequestState{Merged: true}, nil
}

// actionToolSession is an MCP session on a board holding pr, #5.
func actionToolSession(t *testing.T, pr dashboard.PullRequest, writeErr error) (*mcp.ClientSession, *actionSource) {
	t.Helper()

	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	src := &actionSource{writeErr: writeErr}
	src.health = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1}
	src.prs = []dashboard.PullRequest{pr}
	srv := newTestServerWithSources(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+token+".test" {
			return nil
		}

		return []dashboard.Source{src}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+token+`.test"}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	require.Eventually(t, func() bool {
		prs, _ := fetchDashboardWith(t, srv.URL, cookie, "?includeDrafts=true")["pullRequests"].([]any)

		return len(prs) == 1
	}, pollBudget, 10*time.Millisecond)

	return connectMCP(t, srv.URL, createAPIToken(t, srv.URL, cookie)), src
}

func callActionTool(t *testing.T, session *mcp.ClientSession, name string, args map[string]any) *mcp.CallToolResult {
	t.Helper()

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
	require.NoError(t, err)

	return result
}

func actionArgs(number int) map[string]any {
	return map[string]any{"forge": "github", "fullName": "alrayyes/a", "number": number}
}

// #42 is not on the board, so no guard of the board's stands before the forge.
func TestMCP_PullRequestActionTools_MakeTheEndpointsForgeWrite(t *testing.T) {
	t.Parallel()

	for tool, write := range map[string]string{
		"enable_pull_request_auto_merge": "auto_merge",
		"cancel_pull_request_auto_merge": "cancel_auto_merge",
		"merge_pull_request":             "merge@",
		"close_pull_request":             "close",
		"reopen_pull_request":            "reopen",
		"update_pull_request_branch":     "update_branch",
		"rerun_pull_request_checks":      "rerun",
	} {
		t.Run(tool, func(t *testing.T) {
			t.Parallel()

			session, src := actionToolSession(t, humanPR("alice"), nil)

			result := callActionTool(t, session, tool, actionArgs(42))

			require.False(t, result.IsError, "%v", result.Content)
			assert.Equal(t, []string{write}, src.written())
		})
	}
}

func TestMCP_MergePullRequest_PinsTheHeadAndReportsTheBranchDeletion(t *testing.T) {
	t.Parallel()

	session, src := actionToolSession(t, humanPR("alice"), nil)
	args := actionArgs(42)
	args["expectedHeadSha"] = "abc123"
	args["deleteBranch"] = true

	result := callActionTool(t, session, "merge_pull_request", args)

	require.False(t, result.IsError, "%v", result.Content)
	assert.Equal(t, []string{"merge@abc123", "delete_branch"}, src.written())
	assert.Contains(t, toolText(t, result), `"branchDeletion":{"outcome":"deleted"}`)
}

func TestMCP_MergePullRequest_SaysItWasQueuedNotMerged(t *testing.T) {
	t.Parallel()

	session, _ := actionToolSession(t, humanPR("alice"), dashboard.ErrMergeQueued)

	result := callActionTool(t, session, "merge_pull_request", actionArgs(42))

	require.False(t, result.IsError, "%v", result.Content)
	assert.Contains(t, toolText(t, result), `"queued":true`)
	assert.Contains(t, toolText(t, result), `"merged":false`)
}

func TestMCP_UpdatePullRequestBranch_SaysTheForgeOnlyScheduledIt(t *testing.T) {
	t.Parallel()

	session, _ := actionToolSession(t, humanPR("alice"), nil)

	result := callActionTool(t, session, "update_pull_request_branch", actionArgs(42))

	require.False(t, result.IsError, "%v", result.Content)
	assert.Contains(t, toolText(t, result), `"scheduled":true`)
}

func TestMCP_PullRequestActionTools_RefuseWithTheBoardsCodeAndAskTheForgeNothing(t *testing.T) {
	t.Parallel()

	conflicting := humanPR("alice")
	conflicting.MergeStatus = dashboard.MergeConflicting

	for _, tc := range []struct {
		tool, code string
		pr         dashboard.PullRequest
	}{
		{"enable_pull_request_auto_merge", "conflict", conflicting},
		{"cancel_pull_request_auto_merge", "not_mergeable", humanPR("alice")},
		{"merge_pull_request", "conflict", conflicting},
		{"update_pull_request_branch", "already_up_to_date", humanPR("alice")},
		{"rerun_pull_request_checks", "not_mergeable", humanPR("alice")},
	} {
		t.Run(tc.tool, func(t *testing.T) {
			t.Parallel()

			session, src := actionToolSession(t, tc.pr, nil)

			result := callActionTool(t, session, tc.tool, actionArgs(5))

			require.True(t, result.IsError)
			assert.Contains(t, toolText(t, result), tc.code+": ")
			assert.Empty(t, src.written())
		})
	}
}

// Close and reopen have no guard of the board's: the forge decides.
func TestMCP_CloseAndReopenPullRequest_CarryTheForgesRefusal(t *testing.T) {
	t.Parallel()

	for _, tool := range []string{"close_pull_request", "reopen_pull_request"} {
		t.Run(tool, func(t *testing.T) {
			t.Parallel()

			refusal := &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: assert.AnError}
			session, _ := actionToolSession(t, humanPR("alice"), refusal)

			result := callActionTool(t, session, tool, actionArgs(5))

			require.True(t, result.IsError)
			assert.Contains(t, toolText(t, result), "already_merged: ")
		})
	}
}

func TestMCP_HideAndUnhidePullRequest_TakeItOffTheBoardAndBack(t *testing.T) {
	t.Parallel()

	session, src := actionToolSession(t, humanPR("alice"), nil)
	onBoard := func() bool {
		return toolText(t, callActionTool(t, session, "get_dashboard", nil)) != "" &&
			len(callActionTool(t, session, "get_dashboard", nil).StructuredContent.(map[string]any)["pullRequests"].([]any)) == 1
	}

	hidden := callActionTool(t, session, "hide_pull_request", actionArgs(5))
	require.False(t, hidden.IsError, "%v", hidden.Content)
	assert.False(t, onBoard())

	restored := callActionTool(t, session, "unhide_pull_request", actionArgs(5))
	require.False(t, restored.IsError, "%v", restored.Content)
	assert.True(t, onBoard())
	assert.Empty(t, src.written())
}

func TestMCP_HideAndUnhidePullRequest_Refuse(t *testing.T) {
	t.Parallel()

	noOwner := actionArgs(5)
	noOwner["fullName"] = "nope"
	tooLong := actionArgs(5)
	tooLong["days"] = 366

	for _, tc := range []struct {
		name, author, tool, want string
		args                     map[string]any
	}{
		{"a dependency bot's", "dependabot[bot]", "hide_pull_request", "can't be hidden", actionArgs(5)},
		{"too many days", "alice", "hide_pull_request", "days must be between", tooLong},
		{"no owner", "alice", "unhide_pull_request", "fullName must be", noOwner},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			session, _ := actionToolSession(t, humanPR(tc.author), nil)

			result := callActionTool(t, session, tc.tool, tc.args)

			require.True(t, result.IsError)
			assert.Contains(t, toolText(t, result), tc.want)
		})
	}
}

func TestMCP_PullRequestActionTools_AreMarkedDestructiveWhereTheyAre(t *testing.T) {
	t.Parallel()

	session, _ := actionToolSession(t, humanPR("alice"), nil)
	list, err := session.ListTools(t.Context(), nil)
	require.NoError(t, err)
	want := map[string]bool{
		"enable_pull_request_auto_merge": true,
		"cancel_pull_request_auto_merge": false,
		"merge_pull_request":             true,
		"close_pull_request":             true,
		"reopen_pull_request":            false,
		"update_pull_request_branch":     false,
		"rerun_pull_request_checks":      false,
		"hide_pull_request":              false,
		"unhide_pull_request":            false,
	}
	got := map[string]bool{}
	for _, tool := range list.Tools {
		if _, ok := want[tool.Name]; ok && tool.Annotations != nil && tool.Annotations.DestructiveHint != nil {
			got[tool.Name] = *tool.Annotations.DestructiveHint
		}
	}

	assert.Equal(t, want, got)
}
