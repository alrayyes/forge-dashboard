package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A response whose commit has no id, while the head's is known, can't be tied
// to the head: the answer is unknown, not no.
func TestFetch_RollupWithNoCommitId_RunAwaitingApprovalIsUnknown(t *testing.T) {
	t.Parallel()

	srv := staleRollupServer(t, "CLEAN", "samehead", "", nil)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.ApprovalWaitUnknown, result.PullRequests[0].RunAwaitingApproval)
}

// A pull request whose commit list came back empty has no rollup to read.
func TestFetch_NoCommitNodes_RunAwaitingApprovalIsUnknown(t *testing.T) {
	t.Parallel()

	node := stalePRNode("CLEAN", "samehead", "samehead", nil)
	node["commits"] = map[string]any{"nodes": []map[string]any{}}
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes": []map[string]any{{
							"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "ADMIN",
							"owner":        map[string]any{"login": "alrayyes"},
							"pullRequests": map[string]any{"nodes": []map[string]any{node}},
							"issues":       map[string]any{"nodes": []map[string]any{}},
						}},
					},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.ApprovalWaitUnknown, result.PullRequests[0].RunAwaitingApproval)
}
