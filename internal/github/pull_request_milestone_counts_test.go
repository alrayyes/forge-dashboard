package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fetchedPullRequestMilestone reads one pull request in milestone 7 from a
// repository whose milestones are read beside it, with or without counts.
func fetchedPullRequestMilestone(t *testing.T, repoMilestones []map[string]any) *milestoneCounts {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		node := pullRequestNode("CLEAN")
		node["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]["milestone"] = map[string]any{
			"number": 7, "title": "v2",
		}
		node["milestones"] = map[string]any{"nodes": repoMilestones}
		writeJSON(t, w, reposQueryFixture(node))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	require.NotNil(t, result.PullRequests[0].Milestone)

	return &milestoneCounts{open: result.PullRequests[0].Milestone.OpenCount, closed: result.PullRequests[0].Milestone.ClosedCount}
}

type milestoneCounts struct{ open, closed *int }

func TestFetch_PullRequestMilestoneCarriesTheIssueOnlyOpenCount(t *testing.T) {
	t.Parallel()

	got := fetchedPullRequestMilestone(t, []map[string]any{countedMilestone()})

	require.NotNil(t, got.open)
	assert.Equal(t, 2, *got.open)
}

func TestFetch_PullRequestMilestoneCarriesTheIssueOnlyClosedCount(t *testing.T) {
	t.Parallel()

	got := fetchedPullRequestMilestone(t, []map[string]any{countedMilestone()})

	require.NotNil(t, got.closed)
	assert.Equal(t, 3, *got.closed)
}

func TestFetch_PullRequestMilestoneLeavesTheCountsOutWhenTheRepositoryReadHasNone(t *testing.T) {
	t.Parallel()

	got := fetchedPullRequestMilestone(t, []map[string]any{})

	assert.Nil(t, got.open)
}

func TestFetch_PullRequestMilestoneTakesNoCountsFromAnotherMilestone(t *testing.T) {
	t.Parallel()

	other := countedMilestone()
	other["number"] = 8

	got := fetchedPullRequestMilestone(t, []map[string]any{other})

	assert.Nil(t, got.open)
}

func TestFetchRepo_PullRequestMilestoneCarriesTheIssueOnlyOpenCount(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		pr := pullRequestNode("CLEAN")["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]
		pr["milestone"] = map[string]any{"number": 7, "title": "v2"}
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"repository": map[string]any{
					"pullRequests": map[string]any{"nodes": []map[string]any{pr}},
					"issues":       map[string]any{"nodes": []map[string]any{}},
					"milestones":   map[string]any{"nodes": []map[string]any{countedMilestone()}},
				},
			},
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	prs, _, err := github.NewClient("test-token", "", srv.URL).FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 1)
	require.NotNil(t, prs[0].Milestone.OpenCount)
	assert.Equal(t, 2, *prs[0].Milestone.OpenCount)
}
