package api_test

import (
	"context"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// archivingSource lists one repository until it is archived.
type archivingSource struct {
	archived atomic.Bool
	fetches  atomic.Int32
}

func (s *archivingSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *archivingSource) Fetch(_ context.Context) dashboard.Result {
	s.fetches.Add(1)
	res := dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}}
	if !s.archived.Load() {
		res.Repos = []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/tempus-fugit"}}
	}

	return res
}

// An archive delivery starts a full refresh, and is on record before it, so that
// read is the one it is compared with.
func TestWebhook_AnArchiveIsComparedWithTheRefreshItStarts(t *testing.T) {
	t.Parallel()

	source := &archivingSource{}
	srvURL, cookie, service := newTestServerWithService(t, source, shortDebounce)
	token, secret := webhookCredentials(t, srvURL, cookie)
	require.Eventually(t, func() bool { return len(service.Get().Repos) == 1 }, pollBudget, 5*time.Millisecond)
	source.archived.Store(true)

	body := `{"action":"archived","repository":{"name":"tempus-fugit","full_name":"alrayyes/tempus-fugit","owner":{"login":"alrayyes"}}}`
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("X-GitHub-Event", "repository")
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	require.EventuallyWithT(t, func(c *assert.CollectT) {
		assert.Contains(c, service.FactReport().Comparisons, dashboard.FactKindCount{
			Forge: dashboard.ForgeGitHub, Kind: dashboard.FactArchived, Agreed: 1,
			DifferedFields: []dashboard.FieldDifference{},
		})
	}, pollBudget, 5*time.Millisecond)
}
