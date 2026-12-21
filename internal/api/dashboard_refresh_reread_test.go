package api_test

import (
	"net/http"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type expiringAPISource struct {
	fakeConfiguredSource
	expired atomic.Int32
}

func (s *expiringAPISource) ExpireCached() { s.expired.Add(1) }

func TestDashboardRefresh_Body_SaysWhetherCachedAnswersAreReadAgain(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		body    string
		status  int
		expired int32
	}{
		"no body":          {body: "", status: http.StatusOK},
		"reread not asked": {body: `{}`, status: http.StatusOK},
		"reread":           {body: `{"reread":true}`, status: http.StatusOK, expired: 1},
		"not JSON":         {body: `reread`, status: http.StatusBadRequest},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := &expiringAPISource{health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}}
			srv, service, _ := newTestServerWithSourcesAndService(t, func(c settingspkg.Credentials) []dashboard.Source {
				if c.ForgejoURL == "" {
					return nil
				}

				return []dashboard.Source{src}
			})
			sessionCookie, _, _ := registerViaRealCeremony(t, srv)
			putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://t.test"}`, sessionCookie)
			_ = putResp.Body.Close()
			require.Equal(t, http.StatusOK, putResp.StatusCode)
			waitForFirstRefresh(t, service)

			resp := doJSON(t, http.MethodPost, srv.URL+"/api/v1/dashboard/refresh", tc.body, sessionCookie)
			_ = resp.Body.Close()

			assert.Equal(t, tc.status, resp.StatusCode)
			assert.Equal(t, tc.expired, src.expired.Load())
		})
	}
}
