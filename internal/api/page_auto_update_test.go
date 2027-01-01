package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The two page settings: what the endpoint saves and what the dashboard says.

const pageAutoUpdatePath = "/api/v1/pull-requests/auto-update/pages"

func putPageAutoUpdate(t *testing.T, srvURL string, cookie *http.Cookie, body string) int {
	t.Helper()
	resp := doJSON(t, http.MethodPut, srvURL+pageAutoUpdatePath, body, cookie)
	require.NoError(t, resp.Body.Close())

	return resp.StatusCode
}

func pageSettings(t *testing.T, srvURL string, cookie *http.Cookie) map[string]any {
	t.Helper()
	got, ok := fetchDashboardWith(t, srvURL, cookie, "")["pageAutoUpdate"].(map[string]any)
	require.True(t, ok)

	return got
}

func TestPageAutoUpdate_BothPagesStartOff(t *testing.T) {
	t.Parallel()
	srvURL, cookie := updateBranchServer(t, false)

	got := pageSettings(t, srvURL, cookie)

	assert.Equal(t, map[string]any{"pullRequests": false, "bots": false}, got)
}

func TestPageAutoUpdate_On_EveryPullRequestSaysItComesFromThePage(t *testing.T) {
	t.Parallel()
	srvURL, cookie := updateBranchServer(t, false)
	resp := setAutoUpdate(t, srvURL, cookie, 1, false)
	require.NoError(t, resp.Body.Close())

	require.Equal(t, http.StatusNoContent, putPageAutoUpdate(t, srvURL, cookie, `{"page":"pullRequests","enabled":true}`))

	assert.Equal(t, map[string]any{"pullRequests": true, "bots": false}, pageSettings(t, srvURL, cookie))
	got := autoUpdateStates(t, srvURL, cookie)
	for _, number := range []int{1, 2} {
		assert.Equal(t, true, got[number]["enabled"], "#%d, #1 over its own Off", number)
		assert.Equal(t, "page", got[number]["source"], "#%d", number)
	}
	assert.NotEqual(t, "page", got[3]["source"], "a release pull request is left alone")
	assert.Nil(t, updateBranchEntries(t, srvURL, cookie)[1], "the app is about to update it")
}

func TestPageAutoUpdate_Off_ChoicesAreAsBefore(t *testing.T) {
	t.Parallel()
	srvURL, cookie := updateBranchServer(t, true)
	resp := setAutoUpdate(t, srvURL, cookie, 1, false)
	require.NoError(t, resp.Body.Close())
	before := autoUpdateStates(t, srvURL, cookie)

	require.Equal(t, http.StatusNoContent, putPageAutoUpdate(t, srvURL, cookie, `{"page":"pullRequests","enabled":true}`))
	require.Equal(t, http.StatusNoContent, putPageAutoUpdate(t, srvURL, cookie, `{"page":"pullRequests","enabled":false}`))

	assert.Equal(t, before, autoUpdateStates(t, srvURL, cookie))
}

func TestPageAutoUpdate_BotsOn_SaysWhatItFoundBehind(t *testing.T) {
	t.Parallel()
	srvURL, cookie := updateBranchServerWith(t, false, func(pr *dashboard.PullRequest) { pr.Author = "renovate[bot]" })

	resp := doJSON(t, http.MethodPut, srvURL+pageAutoUpdatePath, `{"page":"bots","enabled":true}`, cookie)
	defer func() { require.NoError(t, resp.Body.Close()) }()

	require.Equal(t, http.StatusOK, resp.StatusCode)
	var got map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&got))
	// The fixture's source takes no labels, so nothing can be asked.
	assert.Equal(t, map[string]any{"asked": 0.0, "waiting": 0.0, "failed": 0.0}, got)
}

func TestPageAutoUpdate_BadRequests(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithRepo(t)
	for name, body := range map[string]string{
		"not JSON":     "{",
		"unknown page": `{"page":"issues","enabled":true}`,
		"no page":      `{"enabled":true}`,
		"no value":     `{"page":"bots"}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, http.StatusBadRequest, putPageAutoUpdate(t, srvURL, cookie, body))
		})
	}
}

func TestPageAutoUpdate_NeedsASignIn(t *testing.T) {
	t.Parallel()
	srvURL, _ := newTestServerWithRepo(t)

	got := putPageAutoUpdate(t, srvURL, &http.Cookie{Name: "nobody", Value: "x", Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode}, `{"page":"bots","enabled":true}`)

	assert.Equal(t, http.StatusUnauthorized, got)
}

func TestPageAutoUpdate_RecordsWhoTurnedItOnAndOff(t *testing.T) {
	t.Parallel()
	url, cookie, sink, _ := appHeldServer(t)

	require.Equal(t, http.StatusOK, putPageAutoUpdate(t, url, cookie, `{"page":"bots","enabled":true}`))
	require.Equal(t, http.StatusNoContent, putPageAutoUpdate(t, url, cookie, `{"page":"bots","enabled":false}`))

	got := automationEvents(sink)
	require.Len(t, got, 2)
	for i, code := range []string{"enabled", "disabled"} {
		assert.Equal(t, "page_auto_update", got[i].Subject)
		assert.Equal(t, code, got[i].Code)
		assert.Equal(t, serverevent.SeverityInfo, got[i].Severity)
		assert.NotEmpty(t, got[i].Actor)
		assert.Equal(t, map[string]string{"page": "bots", "initiator": "user"}, got[i].Attrs)
	}
}

func TestMCP_SetPageAutoUpdate_ShowsInTheDashboard(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithRepo(t)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name: "set_page_auto_update", Arguments: map[string]any{"page": "bots", "enabled": true},
	})
	require.NoError(t, err)
	require.False(t, result.IsError, "%v", result.Content)
	assert.Equal(t, true, pageSettings(t, srvURL, cookie)["bots"])
	structured, err := json.Marshal(result.StructuredContent)
	require.NoError(t, err)
	assert.JSONEq(t, `{"page":"bots","enabled":true,"outcome":{"asked":0,"waiting":0,"failed":0}}`, string(structured))

	refused, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name: "set_page_auto_update", Arguments: map[string]any{"page": "issues", "enabled": true},
	})
	require.NoError(t, err)
	assert.True(t, refused.IsError)
}
