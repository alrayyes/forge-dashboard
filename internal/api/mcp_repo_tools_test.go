package api_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The repository tools run the handlers of POST /api/v1/repos/*, and
// refresh_dashboard that of POST /api/v1/dashboard/refresh.

const toolRepo = "alrayyes/forge-dashboard"

func repoArgs(fullName string) map[string]any {
	return map[string]any{"forge": "github", "fullName": fullName}
}

func ignoreArgs(prs, issues bool) map[string]any {
	return map[string]any{"forge": "github", "fullName": toolRepo, "prs": prs, "issues": issues}
}

func TestMCP_IgnoreRepo_HidesItsRowsUntilUnignored(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithRepo(t)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))
	pullRequests := func() any { return fetchDashboard(t, srvURL, cookie)["pullRequests"] }

	ignored := callTool(t, session, "ignore_repo", ignoreArgs(true, false))

	require.False(t, ignored.IsError, "%v", ignored.Content)
	assert.Empty(t, pullRequests())

	back := callTool(t, session, "unignore_repo", repoArgs(toolRepo))

	require.False(t, back.IsError, "%v", back.Content)
	assert.Len(t, pullRequests(), 1)
}

func TestMCP_RepoSettingTools_SetTheRepositorysOwnChoice(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithRepo(t)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))
	row := func(key string) any {
		repos, _ := fetchDashboard(t, srvURL, cookie)["repos"].([]any)
		require.Len(t, repos, 1)
		repo, _ := repos[0].(map[string]any)

		return repo[key]
	}

	for _, tc := range []struct {
		tool, key string
		want      bool
	}{
		{"enable_auto_update_branch", "autoUpdateBranch", true},
		{"disable_auto_update_branch", "autoUpdateBranch", false},
		{"enable_rebase_bots", "rebaseBots", true},
		{"disable_rebase_bots", "rebaseBots", false},
	} {
		result := callTool(t, session, tc.tool, repoArgs(toolRepo))

		require.False(t, result.IsError, "%s: %v", tc.tool, result.Content)
		assert.Equal(t, tc.want, row(tc.key) == true, tc.tool)
	}
}

func TestMCP_RepoTools_RefuseABadRequest(t *testing.T) {
	t.Parallel()

	const badName = "fullName must be"
	srvURL, cookie := newTestServerWithRepo(t)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	for _, tc := range []struct {
		tool, want string
		args       map[string]any
	}{
		{"ignore_repo", "at least one of prs or issues", ignoreArgs(false, false)},
		{"unignore_repo", badName, repoArgs("nope")},
		{"enable_auto_update_branch", badName, repoArgs("nope")},
		{"disable_auto_update_branch", badName, repoArgs("nope")},
		{"enable_rebase_bots", badName, repoArgs("nope")},
		{"disable_rebase_bots", badName, repoArgs("nope")},
	} {
		result := callTool(t, session, tc.tool, tc.args)

		require.True(t, result.IsError, tc.tool)
		assert.Contains(t, toolText(t, result), tc.want, tc.tool)
	}
	assertDestructive(t, session, map[string]bool{
		"ignore_repo": false, "unignore_repo": false,
		"enable_auto_update_branch": false, "disable_auto_update_branch": false,
		"enable_rebase_bots": false, "disable_rebase_bots": false,
	})
}

func TestMCP_RefreshDashboard_RefreshesAndAnswersNoBoard(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithRepo(t)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))
	require.Eventually(t, func() bool {
		prs, _ := fetchDashboard(t, srvURL, cookie)["pullRequests"].([]any)

		return len(prs) == 1
	}, pollBudget, 10*time.Millisecond)

	result := callTool(t, session, "refresh_dashboard", map[string]any{})

	require.False(t, result.IsError, "%v", result.Content)
	assert.Contains(t, toolText(t, result), `"refreshed":`)
	assert.NotContains(t, toolText(t, result), "pullRequests")
	assertDestructive(t, session, map[string]bool{"refresh_dashboard": false})
}

func TestMCP_RefreshDashboard_RefusesBeforeAnyForgeIsSet(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	session := connectMCP(t, srv.URL, createAPIToken(t, srv.URL, cookie))

	result := callTool(t, session, "refresh_dashboard", map[string]any{})

	require.True(t, result.IsError)
	assert.Contains(t, toolText(t, result), "no background refresh is running yet")
}
