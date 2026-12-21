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

// refusedSource is a forge whose read is refused for the GraphQL budget while
// the REST budget has room.
type refusedSource struct{ oneRepoSource }

func (s *refusedSource) Fetch(ctx context.Context) dashboard.Result {
	result := s.oneRepoSource.Fetch(ctx)
	reset := time.Now().Add(time.Hour)
	result.Health.Reachable = false
	result.Health.ErrorKind = dashboard.ForgeErrorRateLimited
	result.Health.RateLimitGraphQL = &dashboard.RateLimit{Limit: 5000, Remaining: 0, ResetsAt: reset}
	result.Health.RateLimitREST = &dashboard.RateLimit{Limit: 5000, Remaining: 100, ResetsAt: reset}

	return result
}

func TestDashboard_ARefusedRefreshLocksOnlyTheSpentBudgetsActions(t *testing.T) {
	t.Parallel()

	srv, _, _, _ := newTestServerWithSettingsStore(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+firstRefreshToken+".test" {
			return nil
		}

		return []dashboard.Source{&refusedSource{}}
	}, false, 5*time.Second)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	put := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+firstRefreshToken+`.test"}`, cookie)
	_ = put.Body.Close()
	require.Equal(t, http.StatusOK, put.StatusCode)

	body := fetchDashboardWith(t, srv.URL, cookie, "")

	forges, _ := body["forges"].([]any)
	require.Len(t, forges, 1)
	forge, _ := forges[0].(map[string]any)
	assert.Equal(t, false, forge["reachable"])
	lock, _ := forge["actionLock"].(map[string]any)
	require.NotNil(t, lock)
	assert.Equal(t, "graphql", lock["scope"])
	assert.Equal(t, "rate_limited", lock["code"])
	assert.Equal(t, []any{"auto_merge", "cancel_auto_merge"}, lock["actions"])
	assert.NotEmpty(t, lock["resetsAt"])

	prs, _ := body["pullRequests"].([]any)
	require.Len(t, prs, 1)
	pr, _ := prs[0].(map[string]any)
	actions, _ := pr["allowedActions"].([]any)
	require.NotEmpty(t, actions)
	for _, a := range actions {
		entry, _ := a.(map[string]any)
		if entry["action"] == "close" {
			assert.Nil(t, entry["blocked"])
		}
	}
}
