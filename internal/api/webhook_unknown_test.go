package api_test

import (
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWebhook_UndeclaredEvent_IsCountedOncePerSignedDelivery(t *testing.T) {
	t.Parallel()

	source := &repoCountingSource{fetchCalls: &atomic.Int64{}}
	timers := &heldTimers{}
	srvURL, sessionCookie, service := newTestServerWithService(t, source, timers.After)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)

	deliver := func(event, signature, body string) int {
		req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
		require.NoError(t, err)
		req.Header.Set("X-GitHub-Event", event)
		req.Header.Set("X-Hub-Signature-256", "sha256="+signature)
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()

		return resp.StatusCode
	}

	body := `{"action":"created"}`
	require.Equal(t, http.StatusNoContent, deliver("deployment", hexHMAC([]byte(body), secret), body))
	require.Equal(t, http.StatusUnauthorized, deliver("deployment", "00", body))
	require.Equal(t, http.StatusNoContent, deliver("push", hexHMAC([]byte(`{}`), secret), `{}`))

	assert.Equal(t, 1, service.UnknownEventCount(dashboard.ForgeGitHub, "deployment", "created"))
	assert.Zero(t, service.UnknownEventCount(dashboard.ForgeGitHub, "push", ""))
}
