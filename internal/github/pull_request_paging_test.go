package github_test

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// pullNode is one open pull request in GitHub's GraphQL pull request
// connection (#5425).
func pullNode(number int, title string) map[string]any {
	return map[string]any{
		"number": number, "title": title, "url": "https://github.com/alrayyes/a/pull/1",
		"isDraft": false, "author": map[string]any{"login": "ryankes"},
		"mergeStateStatus": "CLEAN",
		"headRefOid":       "deadbeef",
		"autoMergeRequest": nil,
		"labels":           map[string]any{"nodes": []map[string]any{}},
		"createdAt":        "2026-09-01T00:00:00Z", "updatedAt": "2026-09-02T00:00:00Z",
		"commits": map[string]any{"nodes": []map[string]any{}},
	}
}

// pullsPage is one page of a repository's pull requests connection, with the
// cursor GitHub hands back when more follow.
func pullsPage(next string, pulls ...map[string]any) map[string]any {
	pageInfo := map[string]any{"hasNextPage": next != "", "endCursor": next}

	return map[string]any{"nodes": pulls, "pageInfo": pageInfo}
}

// TestFetchRepo_PagesThroughEveryOpenPullRequest is #5425: a repository with
// more open pull requests than one page holds lost the older ones.
func TestFetchRepo_PagesThroughEveryOpenPullRequest(t *testing.T) {
	t.Parallel()

	var cursors []any
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		after := body.Variables["after"]
		// Only the reads of the repository's own pages: mapping the rows asks
		// for other things through the same endpoint.
		if _, paging := body.Variables["owner"]; paging {
			cursors = append(cursors, after)
		}
		pulls := pullsPage("c1", pullNode(3, "newest"), pullNode(2, "middle"))
		if after == "c1" {
			pulls = pullsPage("", pullNode(1, "oldest"))
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"pullRequests": pulls,
			"issues":       map[string]any{"nodes": []map[string]any{}},
		}}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	prs, _, err := client.FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 3)
	assert.Equal(t, 1, prs[2].Number)
	assert.Equal(t, []any{nil, "c1"}, cursors)
}

// TestFetchRepo_AStuckPullRequestCursor_FailsInsteadOfLooping: a page that
// hands back the cursor it was asked for would loop for ever, so the read
// stops with an error and the repository keeps its last good list.
func TestFetchRepo_AStuckPullRequestCursor_FailsInsteadOfLooping(t *testing.T) {
	t.Parallel()

	var calls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		_ = readGraphQLRequest(t, r)
		// Past a few calls the stub ends the list, so a read with no guard
		// finishes without an error and fails the assertions at once, where
		// a stub that never ends would hang the test until its timeout.
		next := "c1"
		if calls.Add(1) > 3 {
			next = ""
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"pullRequests": pullsPage(next, pullNode(1, "again")),
			"issues":       map[string]any{"nodes": []map[string]any{}},
		}}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	_, _, err := client.FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.Error(t, err)
	assert.LessOrEqual(t, calls.Load(), int32(3))
}

// repoNodeWithPulls is a batched poll's repository carrying the open pull
// requests the page held and the count GitHub says there are.
func repoNodeWithPulls(total int, pulls ...map[string]any) map[string]any {
	return map[string]any{
		"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "WRITE",
		"owner":             map[string]any{"login": "alrayyes"},
		"pullRequests":      map[string]any{"nodes": pulls},
		"pullRequestsTotal": map[string]any{"totalCount": total},
		"issuesTotal":       map[string]any{"totalCount": 0},
		"issues":            map[string]any{"nodes": []map[string]any{}},
	}
}

// TestFetch_MoreOpenPullRequestsThanOnePage_ReadsTheRest is #5425's other
// half: the batched poll holds one page per repository, so a repository whose
// open pull requests are more than that gets a full read of them.
func TestFetch_MoreOpenPullRequestsThanOnePage_ReadsTheRest(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if _, single := body.Variables["owner"]; single {
			writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
				"pullRequests": pullsPage("", pullNode(3, "newest"), pullNode(2, "middle"), pullNode(1, "oldest")),
				"issues":       map[string]any{"nodes": []map[string]any{}},
			}}})

			return
		}
		writeJSON(t, w, reposPage(repoNodeWithPulls(3, pullNode(3, "newest"))))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Len(t, result.PullRequests, 3)
}

// TestFetch_AFailedFullPullRequestRead_NamesTheRepoFailed: the repository's
// earlier rows stay, because the aggregator keeps those of a failed repo,
// instead of showing a short page as if it were all there is.
func TestFetch_AFailedFullPullRequestRead_NamesTheRepoFailed(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if _, single := body.Variables["owner"]; single {
			http.Error(w, "boom", http.StatusBadGateway)

			return
		}
		writeJSON(t, w, reposPage(repoNodeWithPulls(3, pullNode(3, "newest"))))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Empty(t, result.PullRequests, "a short page must not stand in for the repo's rows")
	require.Len(t, result.FailedRepos, 1)
	assert.Equal(t, "alrayyes/a", result.FailedRepos[0].FullName)
	assert.True(t, result.FailedRepos[0].PullRequests)
	assert.True(t, result.FailedRepos[0].Issues, "the repo is left out whole, so its issues are kept as they were")
	assert.True(t, result.FailedRepos[0].MainBranch, "and so is its main branch row")
}

func TestFetch_Incremental_AFailedFullPullRequestRead_IsFetchedAgainNextPoll(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	client := s.client()
	client.Fetch(t.Context())
	// "a" is pushed to, says it has pull requests the empty page doesn't
	// hold, and the full read of them fails (the stub has no such repository).
	s.pushedAt["a"] = "2026-02-01T00:00:00Z"
	s.pullTotal = map[string]int{"a": 3}
	client.Fetch(dashboard.WithIncremental(t.Context()))
	s.reset()

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	// The stub also logs the repo's own full read as an empty batch.
	require.NotEmpty(t, s.batches, "the repo that failed is fetched again, not skipped as unchanged")
	assert.Equal(t, []string{"a"}, s.batches[0])
	assert.Equal(t, []string{"alrayyes/b"}, result.Unchanged)
}
