package api_test

import (
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A workflow run delivery says which run it is about, so a kept list can be
// brought up to date past a run it lists and not past one it has never seen.
func TestWebhook_AWorkflowRunDeliveryNamesItsRunForAPatchedList(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		run  int64
		want bool
	}{"a run the list has": {run: 4, want: true}, "a run it lacks": {run: 5, want: false}} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			source := &repoCountingSource{fetchCalls: &atomic.Int64{}}
			srvURL, sessionCookie, service := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
				return time.AfterFunc(time.Millisecond, f).Stop
			})
			require.Eventually(t, func() bool { return source.fetchCalls.Load() >= 1 }, time.Second, 5*time.Millisecond)
			token, secret := webhookCredentials(t, srvURL, sessionCookie)
			basis := dashboard.CheckBasis{Head: headSHA, Signature: "x"}
			service.KeepChecks(dashboard.ForgeGitHub, "alrayyes/runs", 1, basis,
				[]dashboard.Check{{Name: "build", State: dashboard.CheckRunning, RunID: 4, RunAttempt: 1, JobID: 9}}, time.Now())

			body := []byte(`{"action":"requested","workflow_run":{"id":` + strconv.FormatInt(tc.run, 10) +
				`,"event":"push","status":"queued","head_sha":"` + headSHA +
				`"},"repository":{"full_name":"alrayyes/runs","name":"runs","owner":{"login":"alrayyes"}}}`)
			req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
			require.NoError(t, err)
			req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
			req.Header.Set("X-GitHub-Event", "workflow_run")
			resp, err := http.DefaultClient.Do(req)
			require.NoError(t, err)
			_ = resp.Body.Close()
			require.Equal(t, http.StatusNoContent, resp.StatusCode)

			require.Eventually(t, func() bool {
				_, ok := service.KeptChecks(dashboard.ForgeGitHub, "alrayyes/runs", 1, basis)

				return !ok
			}, time.Second, 5*time.Millisecond, "the delivery landed")
			_, ok := service.PatchedChecks(dashboard.ForgeGitHub, "alrayyes/runs", 1, basis)
			assert.Equal(t, tc.want, ok)
		})
	}
}
