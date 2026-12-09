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

// A workflow run can be held for approval or fail to start, which no check_run
// reports, so a kept read of the commit's checks must not outlive its delivery.
// It still proves nothing about check deliveries arriving.
func TestWebhook_AWorkflowRunDeliveryMarksItsCommitAndNotTheCheckClass(t *testing.T) {
	t.Parallel()

	source := &repoCountingSource{fetchCalls: &atomic.Int64{}}
	srvURL, sessionCookie, service := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Millisecond, f).Stop
	})
	require.Eventually(t, func() bool { return source.fetchCalls.Load() >= 1 }, time.Second, 5*time.Millisecond)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)

	basis := dashboard.CheckBasis{Head: headSHA, Signature: "x"}
	service.KeepChecks(dashboard.ForgeGitHub, "alrayyes/runs", 1, basis, nil, time.Now())
	require.Eventually(t, func() bool { _, ok := service.KeptChecks(dashboard.ForgeGitHub, "alrayyes/runs", 1, basis); return ok },
		time.Second, time.Millisecond)

	body := []byte(`{"action":"requested","workflow_run":{"id":4,"event":"push","status":"queued","head_sha":"` + headSHA +
		`"},"repository":{"full_name":"alrayyes/runs","name":"runs","owner":{"login":"alrayyes"}}}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
	req.Header.Set("X-GitHub-Event", "workflow_run")
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	assert.Eventually(t, func() bool {
		_, ok := service.KeptChecks(dashboard.ForgeGitHub, "alrayyes/runs", 1, basis)

		return !ok
	}, time.Second, 5*time.Millisecond)
	_, checksSeen := service.LastDelivery(dashboard.ForgeGitHub, "alrayyes/runs", dashboard.EventClassCheck)
	assert.False(t, checksSeen)
}
