package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The board says what was just done before the 204, not at the next read (#6437).
func TestGitHubAutoMerge_Cancel_BoardSaysItIsOff(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := autoMergeBoard(t, armedGitHubPR(nil))

	resp := postForgejoAction(t, srv, cookie, "/api/v1/pull-requests/auto-merge/cancel", "github")
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	assert.Equal(t, false, boardPR(t, srv, cookie)["autoMergeEnabled"])
}

func TestGitHubAutoMerge_Enable_BoardSaysItIsOn(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := autoMergeBoard(t, armedGitHubPR(func(p *dashboard.PullRequest) { p.AutoMergeEnabled = new(false) }))

	resp := postForgejoAction(t, srv, cookie, "/api/v1/pull-requests/auto-merge", "github")
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	pr := boardPR(t, srv, cookie)
	assert.Equal(t, true, pr["autoMergeEnabled"])
	assert.Equal(t, "forge", pr["autoMergeHeldBy"])
}

func TestGitHubAutoMerge_Cancel_RefusedByTheForge_LeavesTheBoardAlone(t *testing.T) {
	t.Parallel()
	srv, cookie, src := autoMergeBoard(t, armedGitHubPR(nil))
	src.refuse.Store(true)

	resp := postForgejoAction(t, srv, cookie, "/api/v1/pull-requests/auto-merge/cancel", "github")
	_ = resp.Body.Close()
	require.NotEqual(t, http.StatusNoContent, resp.StatusCode)

	assert.Equal(t, true, boardPR(t, srv, cookie)["autoMergeEnabled"])
}

// An intent the dashboard holds is on no snapshot, so the stream has to be told.
func TestForgejoAutoMerge_ArmAndCancel_TellTheStream(t *testing.T) {
	t.Parallel()

	src := &fakeConfiguredSource{}
	src.health = dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1}
	src.prs = []dashboard.PullRequest{forgejoPR(nil)}
	srv, service, _ := newTestServerWithSourcesAndService(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoToken == "" {
			return nil
		}

		return []dashboard.Source{src}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://f.example","forgejoToken":"fj_secret"}`, cookie)
	_ = resp.Body.Close()
	require.Eventually(t, func() bool {
		got, _ := fetchDashboardWith(t, srv.URL, cookie, "")["pullRequests"].([]any)

		return len(got) == 1
	}, pollBudget, 10*time.Millisecond)
	ch, unsubscribe, ok := service.Subscribe()
	require.True(t, ok)
	defer unsubscribe()

	for _, path := range []string{"/api/v1/pull-requests/auto-merge", "/api/v1/pull-requests/auto-merge/cancel"} {
		resp := postForgejoAction(t, srv, cookie, path, "forgejo")
		_ = resp.Body.Close()
		require.Equal(t, http.StatusNoContent, resp.StatusCode)

		select {
		case <-ch:
		default:
			t.Fatalf("the stream was not told before the answer to %s", path)
		}
	}
}
