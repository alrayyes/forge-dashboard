package main

import (
	"cmp"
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
	name      string // the repository, "portal" when empty
	down      atomic.Bool
	broken    atomic.Bool
	fullReads atomic.Int64
	// deploymentReads counts the queries for deployments.
	deploymentReads atomic.Int64
}

func (f *deployingForge) serve(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/graphql" || f.down.Load() {
		w.WriteHeader(http.StatusNotFound)

		return
	}
	body, _ := io.ReadAll(r.Body)
	query := string(body)
	name := cmp.Or(f.name, "portal")
	node := map[string]any{
		"name": name, "url": "https://github.com/demo-lab/" + name, "viewerPermission": "WRITE",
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
		f.deploymentReads.Add(1)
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
	watch := newDeploymentNotify(newScheduledStore(t), spy, time.Now())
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

// A run sends a delivery for each state it passes through.
func TestDeploymentDelivery_ABurstOfUnfinishedStatesCostsOneRead(t *testing.T) {
	t.Parallel()
	forge := &deployingForge{}
	srv := httptest.NewServer(http.HandlerFunc(forge.serve))
	t.Cleanup(srv.Close)
	client := github.NewClient("token", srv.URL)
	client.ReadDeployments()
	agg := dashboard.NewAggregator([]dashboard.Source{client},
		dashboard.WithDebounceTimer(func(_ time.Duration, f func()) func() bool {
			return time.AfterFunc(200*time.Millisecond, f).Stop
		}))
	agg.Refresh(t.Context())
	require.EqualValues(t, 1, forge.deploymentReads.Load())

	forge.broken.Store(true)
	for _, state := range []string{"queued", "waiting", "pending", "in_progress"} {
		change, ok := github.WebhookChange([]byte(`{"action":"created","deployment_status":{"state":"` + state + `"},` +
			`"deployment":{"environment":"production"},"repository":{"full_name":"demo-lab/portal","default_branch":"main"}}`))
		require.True(t, ok)
		require.True(t, agg.Delivered(change))
		if !agg.RefreshTargetedDebounced(t.Context(), change, "demo-lab", "portal") {
			require.True(t, agg.RefreshRepoDebounced(t.Context(), dashboard.ForgeGitHub, "demo-lab", "portal", "demo-lab/portal"))
		}
	}

	require.Eventually(t, func() bool {
		rows := agg.Get().MainBranches

		return len(rows) == 1 && len(rows[0].Deployments) == 1 && rows[0].Deployments[0].State == dashboard.DeploymentFailed
	}, 10*time.Second, 10*time.Millisecond)
	assert.Never(t, func() bool { return forge.deploymentReads.Load() > 2 }, 500*time.Millisecond, 20*time.Millisecond)
}

// A failed installation drops its repo rows from the board for that refresh.
// What was told about them is kept, and they aren't read for the first time again.
func TestDeploymentNotify_AFailedInstallationKeepsWhatWasTold(t *testing.T) {
	t.Parallel()
	for name, c := range map[string]struct {
		brokenBefore bool
		want         []string
	}{
		"already told":          {brokenBefore: true, want: []string{"demo-lab/portal production"}},
		"failed during the gap": {want: []string{"demo-lab/portal production"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			flaky, steady := &deployingForge{}, &deployingForge{name: "other"}
			var members []github.Member
			for i, f := range []*deployingForge{flaky, steady} {
				srv := httptest.NewServer(http.HandlerFunc(f.serve))
				t.Cleanup(srv.Close)
				client := github.NewClient("token", srv.URL)
				client.ReadDeployments()
				members = append(members, github.Member{ID: int64(i + 1), Source: client})
			}
			spy := &deploymentSpy{}
			watch := newDeploymentNotify(newScheduledStore(t), spy, time.Now())
			agg := dashboard.NewAggregator([]dashboard.Source{github.NewMulti(members)},
				dashboard.WithSnapshotObserver(watch.Observe))
			refresh := func() dashboard.Snapshot {
				agg.Refresh(t.Context())
				snap := <-watch.boards
				watch.handle(t.Context(), snap)

				return snap
			}

			// The delivery drops the kept answer, so the next refresh reads again.
			change, ok := github.WebhookChange([]byte(`{"action":"created","deployment_status":{"state":"failure"},` +
				`"deployment":{"environment":"production"},"repository":{"full_name":"demo-lab/portal","default_branch":"main"}}`))
			require.True(t, ok)
			breaks := func() {
				flaky.broken.Store(true)
				require.True(t, agg.Delivered(change))
			}

			refresh()
			if c.brokenBefore {
				breaks()
				refresh()
			}
			flaky.down.Store(true)
			gap := refresh()
			require.Len(t, gap.Repos, 1, "the failed installation's repo row is gone")
			if !c.brokenBefore {
				breaks()
			}
			flaky.down.Store(false)
			refresh()
			refresh()

			assert.Equal(t, c.want, spy.take())
		})
	}
}
