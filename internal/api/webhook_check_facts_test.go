package api_test

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// boardWithChecks lists one pull request, and answers a read of its checks.
type boardWithChecks struct {
	fakeCheckerSource
}

func (s *boardWithChecks) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/tempus-fugit"}},
		PullRequests: []dashboard.PullRequest{{
			Forge: dashboard.ForgeGitHub, Repo: "alrayyes/tempus-fugit", Number: 42, HeadSHA: headSHA[:7],
			CI: dashboard.CIPending,
		}},
	}
}

func TestWebhook_CheckFactsAreComparedWithALaterReadAndNeverShown(t *testing.T) {
	t.Parallel()

	source := &boardWithChecks{fakeCheckerSource{
		forge: dashboard.ForgeGitHub,
		checks: []dashboard.Check{{
			Name: "build", State: dashboard.CheckRunning, RunID: 5, URL: "https://github.com/alrayyes/tempus-fugit/actions/runs/5/job/1",
		}},
	}}
	srvURL, cookie, service := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Hour, f).Stop
	})
	require.Eventually(t, func() bool { return len(service.Get().PullRequests) == 1 }, time.Second, 5*time.Millisecond)
	token, secret := webhookCredentials(t, srvURL, cookie)
	before := service.Get().PullRequests[0]

	body := []byte(`{"action":"completed","check_run":{"id":1,"name":"build","status":"completed","conclusion":"failure","head_sha":"` + headSHA +
		`","html_url":"https://github.com/alrayyes/tempus-fugit/actions/runs/5/job/1","app":{"slug":"github-actions"}},` +
		`"repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit","owner":{"login":"alrayyes"}}}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
	req.Header.Set("X-GitHub-Event", "check_run")
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
	assert.Empty(t, service.CheckDisagreements(), "a fact alone proves nothing")

	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name:      "get_pull_request_checks",
		Arguments: map[string]any{"forge": "github", "fullName": "alrayyes/tempus-fugit", "number": 42},
	})
	require.NoError(t, err)
	require.False(t, result.IsError)

	got := service.CheckDisagreements()
	require.Len(t, got, 1)
	assert.Equal(t, "status", got[0].Field)
	assert.Equal(t, "completed", got[0].Fact)
	assert.Equal(t, "in_progress", got[0].Read)
	assert.Equal(t, dashboard.FactCheck, got[0].Kind)
	assert.True(t, got[0].SameVersion)
	assert.Equal(t, map[string]any{"checks": []any{
		map[string]any{"name": "build", "status": "in_progress", "logAvailable": "unavailable", "url": "https://github.com/alrayyes/tempus-fugit/actions/runs/5/job/1", "runId": float64(5)},
	}}, plainStructured(t, result), "what the read said is what is returned")
	assert.Equal(t, before, service.Get().PullRequests[0], "no row moved")
}

func TestWebhook_AWorkflowRunDeliveryNamesWhatStartedItsChecks(t *testing.T) {
	t.Parallel()

	source := &boardWithChecks{fakeCheckerSource{forge: dashboard.ForgeGitHub}}
	srvURL, cookie, service := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Hour, f).Stop
	})
	require.Eventually(t, func() bool { return len(service.Get().PullRequests) == 1 }, time.Second, 5*time.Millisecond)
	token, secret := webhookCredentials(t, srvURL, cookie)
	const repo = `"repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit","owner":{"login":"alrayyes"}}}`
	send := func(event, body string) {
		req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
		require.NoError(t, err)
		req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
		req.Header.Set("X-GitHub-Event", event)
		resp, err := http.DefaultClient.Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusNoContent, resp.StatusCode)
	}

	send("workflow_run", `{"action":"in_progress","workflow_run":{"id":5,"event":"pull_request","status":"in_progress"},`+repo)
	send("check_run", `{"action":"completed","check_run":{"id":1,"name":"build","status":"completed","conclusion":"failure","head_sha":"`+headSHA+
		`","html_url":"https://github.com/alrayyes/tempus-fugit/actions/runs/5/job/1","app":{"slug":"github-actions"}},`+repo)

	got := service.CheckFacts()
	require.Len(t, got, 1)
	assert.Equal(t, "pull_request", got[0].Event)
}
