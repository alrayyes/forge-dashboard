package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func closedPullNode(number int, updatedAt, closedAt, mergedAt string) map[string]any {
	node := map[string]any{
		"number": number, "title": "A change", "url": "https://github.com/alrayyes/a/pull/1",
		"author":    map[string]any{"login": "demo-a", "avatarUrl": "https://avatars.example.com/u/1"},
		"labels":    map[string]any{"nodes": []map[string]any{{"name": "bug", "color": "d73a4a"}}},
		"createdAt": "2026-11-01T10:00:00Z",
		"updatedAt": updatedAt,
		"closedAt":  closedAt,
		"mergedAt":  nil,
	}
	if mergedAt != "" {
		node["mergedAt"] = mergedAt
	}

	return node
}

// closedPullsServer answers every request for alrayyes/a with one page.
func closedPullsServer(t *testing.T, hasNext bool, queries *[]graphqlRequestBody, nodes ...map[string]any) *httptest.Server {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*queries = append(*queries, readGraphQLRequest(t, r))
		writeJSON(t, w, map[string]any{"data": map[string]any{"r0": map[string]any{"pullRequests": map[string]any{
			"pageInfo": map[string]any{"hasNextPage": hasNext && len(*queries) == 1, "endCursor": "Y3Vyc29y"},
			"nodes":    nodes,
		}}}})
	}))
	t.Cleanup(srv.Close)

	return srv
}

func readClosedPulls(t *testing.T, srv *httptest.Server, since time.Time) []dashboard.ClosedPullRequest {
	t.Helper()

	got, err := github.NewClient("test-token", srv.URL).ReadClosedPullRequests(t.Context(), []string{"alrayyes/a"}, since)
	require.NoError(t, err)

	return got
}

func TestReadClosedPullRequests_MapsMergedAndUnmergedOnes(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedPullsServer(t, false, &queries,
		closedPullNode(5, "2026-12-04T10:00:00Z", "2026-12-04T10:00:00Z", "2026-12-04T10:00:00Z"),
		closedPullNode(4, "2026-12-03T10:00:00Z", "2026-12-03T10:00:00Z", ""),
	)

	got := readClosedPulls(t, srv, closedSince)

	require.Len(t, got, 2)
	merged := time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)
	assert.Equal(t, dashboard.ClosedPullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 5, Title: "A change",
		URL: "https://github.com/alrayyes/a/pull/1", Author: "demo-a",
		AuthorAvatarURL: "https://avatars.example.com/u/1",
		Labels:          []dashboard.Label{{Name: "bug", Color: "d73a4a"}},
		CreatedAt:       time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC),
		ClosedAt:        merged, MergedAt: &merged,
	}, got[0])
	assert.Nil(t, got[1].MergedAt)
}

func TestReadClosedPullRequests_AFirstFillAsksForFullPagesUpToTheWindowsEdge(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedPullsServer(t, true, &queries,
		closedPullNode(5, "2026-12-04T10:00:00Z", "2026-12-04T10:00:00Z", ""))

	readClosedPulls(t, srv, closedSince)

	require.Len(t, queries, 2)
	assert.Contains(t, queries[0].Query, "pullRequests(states: [CLOSED, MERGED], first: 100,")
	assert.Contains(t, queries[0].Query, "orderBy: {field: UPDATED_AT, direction: DESC}")
	assert.Equal(t, "Y3Vyc29y", queries[1].Variables["after0"])
}

func TestReadClosedPullRequests_APageReachingBackPastSinceIsTheLast(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedPullsServer(t, true, &queries,
		closedPullNode(9, "2026-12-05T10:00:00Z", "2026-11-05T10:00:00Z", ""),
		closedPullNode(5, "2026-11-04T10:00:00Z", "2026-11-04T10:00:00Z", ""))

	got := readClosedPulls(t, srv, closedSince)

	assert.Len(t, queries, 1)
	assert.Empty(t, got, "a later comment does not move an old close into the span")
}

func TestReadClosedPullRequests_ALaterPollThatFindsNothingIsOneSmallPage(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedPullsServer(t, true, &queries,
		closedPullNode(5, "2026-12-04T10:00:00Z", "2026-12-04T10:00:00Z", ""))

	got := readClosedPulls(t, srv, time.Now().Add(-16*time.Minute))

	assert.Empty(t, got)
	require.Len(t, queries, 1)
	assert.Contains(t, queries[0].Query, "first: 20,")
}
