package api_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func putRepoDefault(t *testing.T, srvURL string, cookie *http.Cookie, body string) int {
	t.Helper()
	req, err := http.NewRequest(http.MethodPut, srvURL+"/api/v1/repos/defaults", strings.NewReader(body))
	require.NoError(t, err)
	req.AddCookie(cookie)
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())

	return resp.StatusCode
}

func onlyRepo(t *testing.T, srvURL string, cookie *http.Cookie) (repo, defaults map[string]any) {
	t.Helper()
	snap := fetchDashboard(t, srvURL, cookie)
	repos, ok := snap["repos"].([]any)
	require.True(t, ok)
	require.Len(t, repos, 1)
	defaults, ok = snap["repoDefaults"].(map[string]any)
	require.True(t, ok)

	return repos[0].(map[string]any), defaults
}

func TestRepoDefault_AFollowerFollowsItAndAnOwnChoiceDoesNot(t *testing.T) {
	t.Parallel()

	for setting, path := range map[string]string{
		"autoUpdateBranch": "/api/v1/repos/auto-update-branch",
		"rebaseBots":       "/api/v1/repos/rebase-bots",
	} {
		t.Run(setting, func(t *testing.T) {
			t.Parallel()

			srvURL, cookie := newTestServerWithRepo(t)

			require.Equal(t, http.StatusNoContent, putRepoDefault(t, srvURL, cookie, `{"setting":"`+setting+`","enabled":true}`))
			repo, defaults := onlyRepo(t, srvURL, cookie)
			assert.Equal(t, true, defaults[setting])
			assert.Equal(t, true, repo[setting])
			assert.Equal(t, false, repo[setting+"Own"])

			resp := postRepoAction(t, srvURL, cookie, path+"/disable", "alrayyes/forge-dashboard")
			require.NoError(t, resp.Body.Close())
			repo, _ = onlyRepo(t, srvURL, cookie)
			assert.Equal(t, false, repo[setting])
			assert.Equal(t, true, repo[setting+"Own"])

			resp = postRepoAction(t, srvURL, cookie, path+"/enable", "alrayyes/forge-dashboard")
			require.NoError(t, resp.Body.Close())
			repo, _ = onlyRepo(t, srvURL, cookie)
			assert.Equal(t, true, repo[setting])
			assert.Equal(t, false, repo[setting+"Own"], "a choice equal to the default is not kept")
		})
	}
}

func TestRepoDefault_BadRequests(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithRepo(t)
	for name, body := range map[string]string{
		"not JSON":        "{",
		"unknown setting": `{"setting":"autoMerge","enabled":true}`,
		"no value":        `{"setting":"rebaseBots"}`,
	} {
		t.Run(name, func(t *testing.T) {
			assert.Equal(t, http.StatusBadRequest, putRepoDefault(t, srvURL, cookie, body))
		})
	}
}

func TestMCP_SetRepoDefault_ShowsInTheDashboard(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithRepo(t)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name: "set_repo_default", Arguments: map[string]any{"setting": "rebaseBots", "enabled": true},
	})
	require.NoError(t, err)
	require.False(t, result.IsError, "%v", result.Content)
	_, defaults := onlyRepo(t, srvURL, cookie)
	assert.Equal(t, true, defaults["rebaseBots"])

	refused, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name: "set_repo_default", Arguments: map[string]any{"setting": "autoMerge", "enabled": true},
	})
	require.NoError(t, err)
	assert.True(t, refused.IsError)
}
