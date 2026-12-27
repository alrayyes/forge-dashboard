package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// deployingForge is a GitHub with one repository and one environment.
type deployingForge struct {
	broken    atomic.Bool
	fullReads atomic.Int64
}

func (f *deployingForge) serve(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/graphql" {
		w.WriteHeader(http.StatusNotFound)

		return
	}
	body, _ := io.ReadAll(r.Body)
	query := string(body)
	node := map[string]any{
		"name": "portal", "url": "https://github.com/demo-lab/portal", "viewerPermission": "WRITE",
		"owner":        map[string]any{"login": "demo-lab"},
		"pullRequests": map[string]any{"nodes": []any{}},
		"issues":       map[string]any{"nodes": []any{}},
		"defaultBranchRef": map[string]any{"name": "main", "target": map[string]any{
			"oid": "0123456789abcdef0123456789abcdef01234567", "committedDate": "2026-12-01T09:00:00Z",
		}},
	}
	data := map[string]any{
		"rateLimit":  map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-12-01T16:00:00Z"},
		"repository": node,
		"viewer": map[string]any{"repositories": map[string]any{
			"pageInfo": map[string]any{"hasNextPage": false}, "nodes": []any{node},
		}},
	}
	if strings.Contains(query, "viewer") && strings.Contains(query, "repositories(") {
		f.fullReads.Add(1)
	}
	if strings.Contains(query, "deployments(") {
		state := "ACTIVE"
		if f.broken.Load() {
			state = "FAILURE"
		}
		data = map[string]any{"r0": map[string]any{
			"deployments": map[string]any{"nodes": []any{map[string]any{
				"environment": "production", "state": state, "createdAt": "2026-12-01T10:00:00Z",
			}}},
			"releases": map[string]any{"nodes": []any{}},
		}}
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
}

// A delivery is all it takes: no page is open and nothing is swept again.
func TestDeploymentNotify_ADeliveryOfAFailedDeploymentPushesOnce(t *testing.T) {
	t.Parallel()
	forge := &deployingForge{}
	srv := httptest.NewServer(http.HandlerFunc(forge.serve))
	t.Cleanup(srv.Close)
	client := github.NewClient("token", srv.URL)
	client.ReadDeployments()
	spy := &deploymentSpy{}
	watch := newDeploymentNotify(newScheduledStore(t), spy)
	agg := dashboard.NewAggregator([]dashboard.Source{client},
		dashboard.WithSnapshotObserver(watch.Observe),
		dashboard.WithDebounceTimer(func(_ time.Duration, f func()) func() bool {
			return time.AfterFunc(time.Millisecond, f).Stop
		}))

	agg.Refresh(t.Context())
	watch.handle(t.Context(), <-watch.boards)
	require.Empty(t, spy.got)
	swept := forge.fullReads.Load()

	forge.broken.Store(true)
	change, ok := github.WebhookChange([]byte(`{"action":"created","deployment_status":{"state":"failure"},` +
		`"deployment":{"environment":"production"},"repository":{"full_name":"demo-lab/portal","default_branch":"main"}}`))
	require.True(t, ok)
	require.True(t, agg.Delivered(change))
	if !agg.RefreshTargetedDebounced(t.Context(), change, "demo-lab", "portal") {
		require.True(t, agg.RefreshRepoDebounced(t.Context(), dashboard.ForgeGitHub, "demo-lab", "portal", "demo-lab/portal"))
	}

	var told []string
	deadline := time.After(10 * time.Second)
	for len(told) == 0 {
		select {
		case snap := <-watch.boards:
			watch.handle(t.Context(), snap)
			told = append(told, spy.take()...)
		case <-deadline:
			t.Fatal("the failed deployment was never told")
		}
	}
	watch.handle(t.Context(), agg.Get())

	assert.Equal(t, []string{"demo-lab/portal production"}, append(told, spy.take()...))
	assert.Equal(t, swept, forge.fullReads.Load(), "nothing swept the account again")
}
