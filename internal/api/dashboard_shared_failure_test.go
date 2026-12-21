package api_test

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// downSource is a forge whose refresh fails with a fault.
type downSource struct {
	forge dashboard.Forge
	fault dashboard.Fault
}

func (s downSource) Forge() dashboard.Forge { return s.forge }

func (s downSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: s.forge, ErrorKind: dashboard.ForgeErrorUnreachable},
		Failed: &dashboard.RequestFailure{Request: dashboard.FailedRequestRefresh, Fault: s.fault},
	}
}

// Every forge failing at once says on the dashboard whether that looks local
// (#4977), and a working forge keeps the field out.
func TestDashboard_SharedFailureIsReportedWhenEveryForgeFails(t *testing.T) {
	t.Parallel()

	const token = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	srv := newTestServerWithSources(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+token+".test" {
			return nil
		}

		return []dashboard.Source{
			downSource{dashboard.ForgeGitHub, dashboard.FaultDNS},
			downSource{dashboard.ForgeForgejo, dashboard.FaultTimeout},
		}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+token+`.test"}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	require.Eventually(t, func() bool {
		forges, _ := fetchDashboard(t, srv.URL, cookie)["forges"].([]any)

		return len(forges) == 2
	}, pollBudget, 10*time.Millisecond)

	assert.Equal(t,
		map[string]any{"looksLocal": true, "signals": []any{"timeout", "dns"}},
		fetchDashboard(t, srv.URL, cookie)["sharedFailure"])
}

func TestDashboard_SharedFailureIsOmittedWhenNothingFailed(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	assert.NotContains(t, fetchDashboard(t, srv.URL, cookie), "sharedFailure")
}
