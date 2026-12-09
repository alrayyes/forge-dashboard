package api_test

import (
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// postRun sends a signed workflow_run delivery of a run on headSHA.
func postRun(t *testing.T, srvURL, token, secret, action, status, conclusion string) {
	t.Helper()

	body := []byte(`{"action":"` + action + `","workflow_run":{"id":4,"event":"push","status":"` + status +
		`","conclusion":` + conclusion + `,"head_sha":"` + headSHA +
		`"},"repository":{"full_name":"alrayyes/runs","name":"runs","owner":{"login":"alrayyes"}}}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
	req.Header.Set("X-GitHub-Event", "workflow_run")
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
}

func runLedgerServer(t *testing.T) (string, string, string, *dashboard.Service) {
	t.Helper()

	source := &repoCountingSource{fetchCalls: &atomic.Int64{}}
	srvURL, sessionCookie, service := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Millisecond, f).Stop
	})
	require.Eventually(t, func() bool { return source.fetchCalls.Load() >= 1 }, time.Second, 5*time.Millisecond)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)

	return srvURL, token, secret, service
}

func TestWebhook_AWorkflowRunDeliveryEntersTheRunLedger(t *testing.T) {
	t.Parallel()

	srvURL, token, secret, service := runLedgerServer(t)
	postRun(t, srvURL, token, secret, "in_progress", "in_progress", "null")

	assert.Eventually(t, func() bool {
		return service.RunsKnownComplete(dashboard.ForgeGitHub, "alrayyes/runs", headSHA)
	}, time.Second, 5*time.Millisecond)
}

func TestWebhook_ARunHeldForApprovalLeavesTheCommitNotKnownComplete(t *testing.T) {
	t.Parallel()

	srvURL, token, secret, service := runLedgerServer(t)
	postRun(t, srvURL, token, secret, "action_required", "completed", `"action_required"`)

	assert.Eventually(t, func() bool {
		return len(service.Runs(dashboard.ForgeGitHub, "alrayyes/runs", headSHA)) == 1
	}, time.Second, 5*time.Millisecond)
	assert.False(t, service.RunsKnownComplete(dashboard.ForgeGitHub, "alrayyes/runs", headSHA))
}
