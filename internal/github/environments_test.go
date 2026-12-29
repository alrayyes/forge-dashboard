package github_test

import (
	"fmt"
	"strconv"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func environmentsOf(t *testing.T, row dashboard.MainBranch) map[string]dashboard.Environment {
	t.Helper()

	require.NotNil(t, row.Environments)
	out := map[string]dashboard.Environment{}
	for _, e := range row.Environments.Items {
		out[e.Name] = e
	}

	return out
}

func utc(day, hour int) time.Time { return time.Date(2026, 12, day, hour, 0, 0, 0, time.UTC) }

// A retry never hides the failure it retries, nor what is still live.
func TestFetch_Environments_AnUnfinishedAttemptIsReportedBesideTheFailure(t *testing.T) {
	t.Parallel()

	for _, state := range []string{"QUEUED", "PENDING", "IN_PROGRESS"} {
		t.Run(state, func(t *testing.T) {
			t.Parallel()
			_, c := newDeploymentForge(t,
				deployed("production", state, shaB, tagRef("v1.0.2"), "2026-12-22T10:00:00Z"),
				deployed("production", "FAILURE", shaB, tagRef("v1.0.1"), "2026-12-21T10:00:00Z"),
				deployed("production", "ACTIVE", shaA, tagRef("v1.0.0"), "2026-12-18T10:00:00Z"),
			)

			row := sweptRow(t, c)

			env := environmentsOf(t, row)["production"]
			require.NotNil(t, env.Attempt)
			assert.Equal(t, dashboard.AttemptRunning, env.Attempt.State)
			assert.Equal(t, "v1.0.2", env.Attempt.Tag)
			require.NotNil(t, env.Finished)
			assert.Equal(t, dashboard.DeploymentFailed, env.Finished.State)
			assert.Equal(t, "v1.0.1", env.Finished.Tag)
			require.NotNil(t, env.Live)
			assert.Equal(t, "v1.0.0", env.Live.Tag)
			assert.Equal(t, shaA, env.Live.FullSHA)
			require.Len(t, row.Deployments, 1)
			assert.Equal(t, dashboard.DeploymentFailed, row.Deployments[0].State, "the failed line stays")
		})
	}
}

func TestFetch_Environments_AnAbandonedAttemptIsIgnored(t *testing.T) {
	t.Parallel()
	_, c := newDeploymentForge(t,
		deployed("production", "ABANDONED", shaB, nil, "2026-12-22T10:00:00Z"),
		deployed("production", "SUCCESS", shaA, tagRef("v1.0.0"), "2026-12-18T10:00:00Z"),
		deployed("ghost", "ABANDONED", shaB, nil, "2026-12-22T10:00:00Z"),
	)

	envs := environmentsOf(t, sweptRow(t, c))

	require.Len(t, envs, 1)
	assert.Nil(t, envs["production"].Attempt)
	assert.Equal(t, dashboard.DeploymentSucceeded, envs["production"].Finished.State)
}

func TestFetch_Environments_AWaitingAttemptNeedsApprovalOnlyWithAReviewer(t *testing.T) {
	t.Parallel()

	reviewer := []map[string]any{{"type": "User", "reviewer": map[string]any{"login": "demo"}}}
	cases := map[string]struct {
		pending    []map[string]any
		want       dashboard.AttemptState
		canApprove bool
	}{
		"a reviewer to ask": {
			pending: []map[string]any{{"environment": map[string]any{"id": 1, "name": "production"}, "reviewers": reviewer, "current_user_can_approve": true}},
			want:    dashboard.AttemptApproval, canApprove: true,
		},
		"a reviewer who isn't the owner": {
			pending: []map[string]any{{"environment": map[string]any{"id": 1, "name": "production"}, "reviewers": reviewer}},
			want:    dashboard.AttemptApproval,
		},
		"a wait timer alone": {
			pending: []map[string]any{{"environment": map[string]any{"id": 1, "name": "production"}, "reviewers": []any{}}},
			want:    dashboard.AttemptWaiting,
		},
		"another environment of the run has the reviewer": {
			pending: []map[string]any{{"environment": map[string]any{"id": 2, "name": "staging"}, "reviewers": reviewer}},
			want:    dashboard.AttemptWaiting,
		},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f, client := newDeploymentForge(t, deployed("production", "WAITING", shaB, tagRef("v1.0.1"), "2026-12-22T10:00:00Z"))
			f.set(func() { f.pending = c.pending })

			env := environmentsOf(t, sweptRow(t, client))["production"]

			require.NotNil(t, env.Attempt)
			assert.Equal(t, c.want, env.Attempt.State)
			assert.Equal(t, c.canApprove, env.Attempt.CanApprove)
			assert.EqualValues(t, 9, env.Attempt.RunID)
		})
	}
}

func TestFetch_Environments_SaysWhetherTheWholeHistoryWasRead(t *testing.T) {
	t.Parallel()

	for _, more := range []bool{false, true} {
		t.Run(strconv.FormatBool(more), func(t *testing.T) {
			t.Parallel()
			f, c := newDeploymentForge(t, deployed("production", "FAILURE", shaB, nil, "2026-12-22T10:00:00Z"))
			f.set(func() { f.moreDeployments = more })

			row := sweptRow(t, c)

			assert.Equal(t, !more, row.Environments.HistoryComplete)
			assert.Nil(t, environmentsOf(t, row)["production"].Live)
		})
	}
}

func TestFetch_Environments_TornDownOnesAreLeftOut(t *testing.T) {
	t.Parallel()
	_, c := newDeploymentForge(t,
		deployed("destroyed", "DESTROYED", shaB, nil, "2026-12-22T10:00:00Z"),
		deployed("destroyed", "ACTIVE", shaA, nil, "2026-12-21T10:00:00Z"),
		deployed("retired", "INACTIVE", shaB, nil, "2026-12-22T10:00:00Z"),
		deployed("retired", "INACTIVE", shaA, nil, "2026-12-21T10:00:00Z"),
		deployed("again", "QUEUED", shaB, nil, "2026-12-22T10:00:00Z"),
		deployed("again", "DESTROYED", shaA, nil, "2026-12-21T10:00:00Z"),
		deployed("again", "ACTIVE", shaA, nil, "2026-12-20T10:00:00Z"),
	)

	row := sweptRow(t, c)
	envs := environmentsOf(t, row)

	require.Len(t, envs, 1)
	assert.Nil(t, envs["again"].Live, "what was torn down is not live")
	assert.Equal(t, 1, row.Environments.Total)
	assert.Empty(t, row.Deployments)
}

func TestFetch_Environments_UpToDateAndUnknownDiffer(t *testing.T) {
	t.Parallel()
	f, c := newDeploymentForge(t,
		deployed("head", "ACTIVE", shaHead, nil, "2026-12-22T10:00:00Z"),
		deployed("behind", "ACTIVE", shaA, nil, "2026-12-22T10:00:00Z"),
		deployed("uncomparable", "ACTIVE", shaB, nil, "2026-12-22T10:00:00Z"),
		deployed("nothing", "FAILURE", shaB, nil, "2026-12-22T10:00:00Z"),
	)
	f.set(func() { f.ahead = map[string]int{shaA: 3} })

	envs := environmentsOf(t, sweptRow(t, c))

	require.NotNil(t, envs["head"].Behind)
	assert.Zero(t, *envs["head"].Behind)
	require.NotNil(t, envs["behind"].Behind)
	assert.Equal(t, 3, *envs["behind"].Behind)
	assert.Nil(t, envs["uncomparable"].Behind)
	assert.Nil(t, envs["nothing"].Behind)
}

func TestFetch_Environments_MoreThanTenKeepFailedAndWaitingThenTheNewest(t *testing.T) {
	t.Parallel()
	var nodes []map[string]any
	for i := range 12 {
		nodes = append(nodes, deployed(fmt.Sprintf("e%02d", i), "ACTIVE", shaHead, nil, utc(22, 23-i).Format(time.RFC3339)))
	}
	nodes = append(nodes,
		deployed("old-failed", "FAILURE", shaA, nil, utc(1, 1).Format(time.RFC3339)),
		deployed("old-waiting", "WAITING", shaA, nil, utc(1, 1).Format(time.RFC3339)),
	)
	_, c := newDeploymentForge(t, nodes...)

	row := sweptRow(t, c)
	envs := environmentsOf(t, row)

	assert.Equal(t, 14, row.Environments.Total)
	assert.Len(t, envs, 10)
	assert.Contains(t, envs, "old-failed")
	assert.Contains(t, envs, "old-waiting")
	assert.Contains(t, envs, "e07")
	assert.NotContains(t, envs, "e08")
}

func TestFetch_Environments_AFailedOrWaitingOneIsNeverDropped(t *testing.T) {
	t.Parallel()
	var nodes []map[string]any
	for i := range 12 {
		nodes = append(nodes, deployed(fmt.Sprintf("e%02d", i), "FAILURE", shaA, nil, utc(22, i).Format(time.RFC3339)))
	}
	_, c := newDeploymentForge(t, nodes...)

	row := sweptRow(t, c)

	assert.Len(t, row.Environments.Items, 12)
}

func TestFetch_Environments_WhoWhenAndWhere(t *testing.T) {
	t.Parallel()
	node := deployed("production", "ACTIVE", shaA, tagRef("v1.0.0"), "2026-12-22T10:00:00Z")
	node["creator"] = map[string]any{"login": "demo", "avatarUrl": "https://avatars.example/u", "url": "https://github.com/demo"}
	node["latestStatus"] = map[string]any{
		"createdAt": "2026-12-22T10:05:00Z", "logUrl": "https://github.com/alrayyes/a/actions/runs/77/job/1",
		"environmentUrl": "https://app.example.com/x",
	}
	_, c := newDeploymentForge(t, node)

	row := sweptRow(t, c)
	live := environmentsOf(t, row)["production"].Live

	require.NotNil(t, live)
	assert.Equal(t, &dashboard.DeploymentActor{Login: "demo", AvatarURL: "https://avatars.example/u", URL: "https://github.com/demo"}, live.Actor)
	assert.True(t, live.At.Equal(utc(22, 10).Add(5*time.Minute)))
	assert.Equal(t, "https://github.com/alrayyes/a/actions/runs/77/job/1", live.RunURL)
	assert.EqualValues(t, 77, live.RunID)
	assert.Equal(t, "https://app.example.com/x", live.Address)
	assert.Equal(t, "https://github.com/alrayyes/a/deployments/production", environmentsOf(t, row)["production"].HistoryURL)
}

func TestFetch_Environments_LinksAreNotTakenOnTrust(t *testing.T) {
	t.Parallel()

	cases := map[string]struct{ log, address string }{
		"another host":       {log: "https://evil.example/alrayyes/a/actions/runs/1", address: "javascript:alert(1)"},
		"another repository": {log: "https://github.com/alrayyes/b/actions/runs/1", address: "ftp://app.example.com"},
		"not a run":          {log: "https://github.com/alrayyes/a/pull/1", address: "mailto:demo@example.com"},
		"credentials":        {log: "https://x@github.com/alrayyes/a/actions/runs/1", address: "https://user@app.example.com"},
		"no host":            {log: "/alrayyes/a/actions/runs/1", address: "https:///x"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			node := deployed("production", "ACTIVE", shaA, nil, "2026-12-22T10:00:00Z")
			node["latestStatus"] = map[string]any{"createdAt": "2026-12-22T10:00:00Z", "logUrl": c.log, "environmentUrl": c.address}
			_, client := newDeploymentForge(t, node)

			live := environmentsOf(t, sweptRow(t, client))["production"].Live

			assert.Empty(t, live.RunURL)
			assert.Zero(t, live.RunID)
			assert.Empty(t, live.Address)
		})
	}
}

// GitHub adds an inactive status to a deployment a newer one replaced, so its
// latest status says when that happened and not when it went out.
func TestFetch_Environments_ATimeComesFromTheSuccessStatus(t *testing.T) {
	t.Parallel()
	replaced := deployed("production", "INACTIVE", shaA, tagRef("v1.0.0"), "2026-12-21T10:00:00Z")
	replaced["id"] = "D_1"
	f, c := newDeploymentForge(t,
		deployed("production", "FAILURE", shaB, tagRef("v1.0.1"), "2026-12-22T10:00:00Z"),
		replaced,
	)
	f.set(func() {
		f.statuses = map[string][]map[string]any{"D_1": {
			{"state": "INACTIVE", "createdAt": "2026-12-21T10:00:00Z"},
			{"state": "SUCCESS", "createdAt": "2026-12-18T09:00:00Z"},
		}}
	})

	live := environmentsOf(t, sweptRow(t, c))["production"].Live

	require.NotNil(t, live)
	require.NotNil(t, live.At)
	assert.True(t, live.At.Equal(utc(18, 9)))
}

func TestFetch_Environments_ARefusalAndAFailedReadAreToldApart(t *testing.T) {
	t.Parallel()

	t.Run("not allowed", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t)
		f.set(func() { f.refuse = true })

		row := sweptRow(t, c)

		assert.Equal(t, dashboard.EnvironmentsForbidden, row.EnvironmentsError)
		assert.Nil(t, row.Environments)
	})

	t.Run("could not be read", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t)
		f.set(func() { f.down = true })

		row := sweptRow(t, c)

		assert.Equal(t, dashboard.EnvironmentsUnreadable, row.EnvironmentsError)
		assert.False(t, row.DeploymentsRead)
	})

	t.Run("the last answer stays when a later read fails", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("production", "FAILURE", shaB, nil, "2026-12-22T10:00:00Z"))
		sweptRow(t, c)
		f.set(func() { f.down = true })
		c.Forget(dashboard.Fact{Kind: dashboard.FactDeployment, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"})

		row := sweptRow(t, c)

		assert.Equal(t, dashboard.EnvironmentsUnreadable, row.EnvironmentsError)
		assert.Len(t, row.Deployments, 1)
		assert.Len(t, environmentsOf(t, row), 1)
	})
}
