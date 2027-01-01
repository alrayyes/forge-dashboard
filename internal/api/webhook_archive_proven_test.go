package api_test

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Once twenty reads have agreed with archive deliveries, the next one takes the
// repository off by itself: the forge, which still lists it here, isn't read.
func TestWebhook_AProvenArchiveIsAppliedFromTheDelivery(t *testing.T) {
	t.Parallel()

	source := &archivingSource{}
	srvURL, cookie, service := newTestServerWithService(t, source, shortDebounce)
	token, secret := webhookCredentials(t, srvURL, cookie)
	listed := func(n int) func() bool { return func() bool { return len(service.Get().Repos) == n } }
	require.Eventually(t, listed(1), pollBudget, 5*time.Millisecond)

	deliver := func(action string) {
		body := `{"action":"` + action + `","repository":{"name":"tempus-fugit","full_name":"alrayyes/tempus-fugit","owner":{"login":"alrayyes"}}}`
		req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
		require.NoError(t, err)
		req.Header.Set("X-GitHub-Event", "repository")
		req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusNoContent, resp.StatusCode)
	}
	agreed := func(n int) func() bool {
		return func() bool {
			for _, c := range service.FactReport().Comparisons {
				if c.Kind == dashboard.FactArchived {
					return c.Agreed == n
				}
			}

			return false
		}
	}

	for round := range 20 {
		source.archived.Store(true)
		deliver("archived")
		require.Eventually(t, agreed(round+1), pollBudget, 5*time.Millisecond)
		source.archived.Store(false)
		deliver("unarchived")
		require.Eventually(t, listed(1), pollBudget, 5*time.Millisecond)
	}

	before := source.fetches.Load()
	deliver("archived")

	assert.Empty(t, service.Get().Repos)
	assert.Never(t, func() bool { return source.fetches.Load() > before }, 500*time.Millisecond, 5*time.Millisecond,
		"a proven archive reads nothing")
}
