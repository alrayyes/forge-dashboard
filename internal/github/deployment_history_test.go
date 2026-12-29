package github_test

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// historyServer answers the history query with nodes, and says a waiting run
// has a required reviewer in the environments in review.
func historyServer(t *testing.T, more bool, review []string, queries *[]graphqlRequestBody, nodes ...map[string]any) *github.Client {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if queries != nil {
			*queries = append(*queries, body)
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"url": "https://github.com/alrayyes/a",
			"deployments": map[string]any{
				"nodes":    append([]map[string]any{}, nodes...),
				"pageInfo": map[string]any{"hasNextPage": more},
			},
		}}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs/9/pending_deployments", func(w http.ResponseWriter, _ *http.Request) {
		pending := []map[string]any{}
		for _, name := range review {
			pending = append(pending, map[string]any{
				"environment":              map[string]any{"id": 1, "name": name},
				"current_user_can_approve": true,
				"reviewers":                []map[string]any{{"type": "User", "reviewer": map[string]any{"login": "alrayyes"}}},
			})
		}
		writeJSON(t, w, pending)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", srv.URL)
}

// statused gives a node its statuses, each a state and a time.
func statused(node map[string]any, pairs ...string) map[string]any {
	var statuses []map[string]any
	for pair := range slices.Chunk(pairs, 2) {
		statuses = append(statuses, map[string]any{"state": pair[0], "createdAt": pair[len(pair)-1]})
	}
	node["statuses"] = map[string]any{"nodes": statuses}

	return node
}

func historyOf(t *testing.T, c *github.Client) dashboard.DeploymentHistory {
	t.Helper()

	history, err := c.GetDeploymentHistory(t.Context(), "alrayyes", "a", "production")
	require.NoError(t, err)

	return history
}

func tags(items []dashboard.DeploymentHistoryEntry) []string {
	var out []string
	for _, item := range items {
		out = append(out, item.Tag)
	}

	return out
}

func TestGetDeploymentHistory_AsksForThatEnvironmentInOneQuery(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	c := historyServer(t, true, nil, &queries,
		deployed("production", "ACTIVE", shaA, tagRef("v1.0.0"), "2026-12-18T10:00:00Z"))

	history := historyOf(t, c)

	require.Len(t, queries, 1)
	assert.Equal(t, "production", queries[0].Variables["environment"])
	assert.Contains(t, queries[0].Query, "environments: [$environment]")
	assert.NotContains(t, queries[0].Query, "production")
	assert.Equal(t, "production", history.Environment)
	assert.Equal(t, "https://github.com/alrayyes/a/deployments/production", history.HistoryURL)
	assert.True(t, history.More)
	require.Len(t, history.Items, 1)
	entry := history.Items[0]
	assert.Equal(t, dashboard.HistorySucceeded, entry.State)
	assert.True(t, entry.Live)
	assert.Equal(t, shaA, entry.FullSHA)
	assert.Equal(t, int64(9), entry.RunID)
}

// A replaced deployment's latest status says when it was replaced, not when it
// went out.
func TestGetDeploymentHistory_AReplacedDeploymentIsDatedByItsSuccess(t *testing.T) {
	t.Parallel()

	c := historyServer(t, false, nil, nil,
		deployed("production", "FAILURE", shaB, tagRef("v2.5.0"), "2026-12-22T10:00:00Z"),
		deployed("production", "ACTIVE", shaA, tagRef("v2.4.1"), "2026-12-20T10:00:00Z"),
		statused(deployed("production", "INACTIVE", shaA, tagRef("v2.4.0"), "2026-12-20T10:00:05Z"),
			"INACTIVE", "2026-12-20T10:00:05Z", "SUCCESS", "2026-12-16T09:00:00Z"),
		statused(deployed("production", "INACTIVE", shaA, tagRef("never-went-out"), "2026-12-15T10:00:00Z"),
			"INACTIVE", "2026-12-16T09:00:00Z"),
	)

	history := historyOf(t, c)

	require.Equal(t, []string{"v2.5.0", "v2.4.1", "v2.4.0"}, tags(history.Items))
	assert.Equal(t, dashboard.HistoryFailed, history.Items[0].State)
	assert.False(t, history.Items[0].Live)
	assert.True(t, history.Items[1].Live)
	assert.Equal(t, dashboard.HistorySucceeded, history.Items[2].State)
	assert.False(t, history.Items[2].Live)
	require.NotNil(t, history.Items[2].At)
	assert.Equal(t, utc(16, 9), history.Items[2].At.UTC())
}

func TestGetDeploymentHistory_OnlyTheNewestUnfinishedDeploymentIsListed(t *testing.T) {
	t.Parallel()

	c := historyServer(t, false, nil, nil,
		deployed("production", "IN_PROGRESS", shaB, tagRef("v3"), "2026-12-22T10:00:00Z"),
		deployed("production", "QUEUED", shaB, tagRef("stale"), "2026-12-21T10:00:00Z"),
		deployed("production", "ABANDONED", shaB, tagRef("abandoned"), "2026-12-21T09:00:00Z"),
		deployed("production", "ACTIVE", shaA, tagRef("v2"), "2026-12-18T10:00:00Z"),
	)

	history := historyOf(t, c)

	require.Equal(t, []string{"v3", "v2"}, tags(history.Items))
	assert.Equal(t, dashboard.HistoryRunning, history.Items[0].State)
	assert.True(t, history.Items[1].Live)
}

func TestGetDeploymentHistory_AWaitingAttemptSaysWhetherItNeedsApproval(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		review []string
		want   dashboard.DeploymentHistoryState
	}{
		"held":     {nil, dashboard.HistoryWaiting},
		"reviewer": {[]string{"production"}, dashboard.HistoryApproval},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := historyServer(t, false, tc.review, nil,
				deployed("production", "WAITING", shaB, tagRef("v3"), "2026-12-22T10:00:00Z"))

			history := historyOf(t, c)

			require.Len(t, history.Items, 1)
			assert.Equal(t, tc.want, history.Items[0].State)
		})
	}
}

func TestGetDeploymentHistory_ATornDownEnvironmentHasNothingLive(t *testing.T) {
	t.Parallel()

	c := historyServer(t, false, nil, nil,
		statused(deployed("production", "INACTIVE", shaA, tagRef("v1"), "2026-12-18T10:00:00Z"),
			"INACTIVE", "2026-12-18T10:00:00Z", "SUCCESS", "2026-12-17T10:00:00Z"))

	history := historyOf(t, c)

	require.Len(t, history.Items, 1)
	assert.False(t, history.Items[0].Live)
}

func TestGetDeploymentHistory_NoDeploymentsIsAnEmptyList(t *testing.T) {
	t.Parallel()

	history := historyOf(t, historyServer(t, false, nil, nil))

	assert.NotNil(t, history.Items)
	assert.Empty(t, history.Items)
}
