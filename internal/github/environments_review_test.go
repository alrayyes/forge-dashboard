package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func replacedBy(id, sha, at string) map[string]any {
	node := deployed("production", "INACTIVE", sha, nil, at)
	node["id"] = id

	return node
}

func succeededAt(at string) []map[string]any {
	return []map[string]any{{"state": "INACTIVE", "createdAt": at}, {"state": "SUCCESS", "createdAt": at}}
}

func neverSucceededAt(at string) []map[string]any {
	return []map[string]any{{"state": "INACTIVE", "createdAt": at}, {"state": "QUEUED", "createdAt": at}}
}

func TestFetch_Deployments_ADeliveryDuringAReadIsNotLost(t *testing.T) {
	t.Parallel()
	f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, nil, "2026-12-22T10:00:00Z"))
	f.set(func() {
		f.during = func() {
			c.Forget(dashboard.Fact{Kind: dashboard.FactDeployment, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"})
		}
	})

	sweptRow(t, c)
	sweptRow(t, c)

	assert.Len(t, f.queries, 2, "what was read before the delivery is read again")
}

func TestFetch_Environments_AnAbandonedDeploymentDoesNotTearOneDown(t *testing.T) {
	t.Parallel()
	f, c := newDeploymentForge(t,
		deployed("production", "ABANDONED", shaB, nil, "2026-12-22T10:00:00Z"),
		replacedBy("D_1", shaA, "2026-12-21T10:00:00Z"),
	)
	f.set(func() { f.statuses = map[string][]map[string]any{"D_1": succeededAt("2026-12-21T10:00:00Z")} })

	env := environmentsOf(t, sweptRow(t, c))["production"]

	require.NotNil(t, env.Live)
	assert.Equal(t, shaA, env.Live.FullSHA)
}

func TestFetch_Environments_LiveIsADeploymentThatSucceeded(t *testing.T) {
	t.Parallel()
	active := deployed("production", "ACTIVE", shaA, nil, "2026-12-20T10:00:00Z")
	cases := map[string]struct {
		nodes    []map[string]any
		statuses map[string][]map[string]any
		want     string
	}{
		"an inactive one that never succeeded is passed over": {
			nodes:    []map[string]any{replacedBy("D_1", shaB, "2026-12-22T10:00:00Z"), active},
			statuses: map[string][]map[string]any{"D_1": neverSucceededAt("2026-12-22T10:00:00Z")},
			want:     shaA,
		},
		"an active one is preferred to a newer inactive one": {
			nodes:    []map[string]any{replacedBy("D_1", shaB, "2026-12-22T10:00:00Z"), active},
			statuses: map[string][]map[string]any{"D_1": succeededAt("2026-12-22T10:00:00Z")},
			want:     shaA,
		},
		"with none active, the newest that succeeded": {
			nodes: []map[string]any{
				deployed("production", "FAILURE", shaHead, nil, "2026-12-23T10:00:00Z"),
				replacedBy("D_2", shaHead, "2026-12-22T10:00:00Z"),
				replacedBy("D_1", shaB, "2026-12-21T10:00:00Z"),
			},
			statuses: map[string][]map[string]any{
				"D_2": neverSucceededAt("2026-12-22T10:00:00Z"),
				"D_1": succeededAt("2026-12-21T10:00:00Z"),
			},
			want: shaB,
		},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f, client := newDeploymentForge(t, c.nodes...)
			f.set(func() { f.statuses = c.statuses })

			row := sweptRow(t, client)
			env := environmentsOf(t, row)["production"]

			require.NotNil(t, env.Live)
			assert.Equal(t, c.want, env.Live.FullSHA)
			require.Len(t, row.Deployments, 1)
			if row.Deployments[0].State == dashboard.DeploymentSucceeded {
				assert.Equal(t, dashboard.ShortSHA(c.want), row.Deployments[0].SHA, "the line names what is live")
			} else {
				require.NotNil(t, row.Deployments[0].Live)
				assert.Equal(t, dashboard.ShortSHA(c.want), row.Deployments[0].Live.SHA)
			}
		})
	}
}

func TestFetch_Environments_ASuccessIsFoundAmongManyStatuses(t *testing.T) {
	t.Parallel()
	f, c := newDeploymentForge(t, replacedBy("D_1", shaA, "2026-12-21T10:00:00Z"))
	statuses := succeededAt("2026-12-18T09:00:00Z")
	for range 12 {
		statuses = append(statuses, map[string]any{"state": "IN_PROGRESS", "createdAt": "2026-12-18T08:00:00Z"})
	}
	f.set(func() {
		f.statuses = map[string][]map[string]any{"D_1": statuses}
		f.nodes = append([]map[string]any{deployed("production", "FAILURE", shaB, nil, "2026-12-22T10:00:00Z")}, f.nodes...)
	})

	live := environmentsOf(t, sweptRow(t, c))["production"].Live

	require.NotNil(t, live)
	require.NotNil(t, live.At)
	assert.True(t, live.At.Equal(utc(18, 9)))
}

func TestFetch_Environments_ACountThatFailsIsAskedOnceARead(t *testing.T) {
	t.Parallel()
	f, c := newDeploymentForge(t, deployed("production", "ACTIVE", shaA, nil, "2026-12-22T10:00:00Z"))
	f.set(func() { f.compareStatus = 500 })

	sweptRow(t, c)

	assert.Len(t, f.comparisons(), 1, "the line and the environment share one answer")
}
