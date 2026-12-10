package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// An issue's own milestone reads GitHub's counts, which include pull requests.
// The repository's milestones are read with issue-only counts beside it, and
// those are what the row carries.
func countedMilestone() map[string]any {
	return map[string]any{
		"number": 7, "title": "v2", "state": "OPEN", "url": "https://github.com/alrayyes/a/milestone/7",
		"openIssueCount": 5, "closedIssueCount": 9,
		"openIssues": map[string]any{"totalCount": 2}, "closedIssues": map[string]any{"totalCount": 3},
	}
}

func countedMilestoneIssue() map[string]any {
	node := issueNode(1, "first")
	node["milestone"] = map[string]any{
		"number": 7, "title": "v2", "state": "OPEN", "url": "https://github.com/alrayyes/a/milestone/7",
		"openIssueCount": 5, "closedIssueCount": 9,
	}

	return node
}

func TestFetch_MilestoneCountsLeavePullRequestsOut(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		repo := repoNodeWithIssues("a", 1, []map[string]any{countedMilestoneIssue()})
		repo["milestones"] = map[string]any{"nodes": []map[string]any{countedMilestone()}}
		writeJSON(t, w, reposPage(repo))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.Issues, 1)
	require.NotNil(t, result.Issues[0].Milestone)
	assert.Equal(t, 2, result.Issues[0].Milestone.OpenCount)
	assert.Equal(t, 3, result.Issues[0].Milestone.ClosedCount)
}

func TestFetchRepo_MilestoneCountsLeavePullRequestsOut(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"repository": map[string]any{
					"pullRequests": map[string]any{"nodes": []map[string]any{}},
					"issues":       map[string]any{"nodes": []map[string]any{countedMilestoneIssue()}},
					"milestones":   map[string]any{"nodes": []map[string]any{countedMilestone()}},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	_, issues, err := github.NewClient("test-token", "", srv.URL).FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, issues, 1)
	assert.Equal(t, 2, issues[0].Milestone.OpenCount)
	assert.Equal(t, 3, issues[0].Milestone.ClosedCount)
}
