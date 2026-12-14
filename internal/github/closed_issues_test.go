package github_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var closedSince = time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)

func closedNode(number int, reason any, closedAt string) map[string]any {
	return map[string]any{
		"number": number, "title": "Issue", "url": "https://github.com/alrayyes/a/issues/1",
		"author":      map[string]any{"login": "demo-a", "avatarUrl": "https://avatars.example.com/u/1"},
		"labels":      map[string]any{"nodes": []map[string]any{{"name": "bug", "color": "d73a4a"}}},
		"createdAt":   "2026-11-01T10:00:00Z",
		"closedAt":    closedAt,
		"stateReason": reason,
	}
}

func closedPage(hasNext bool, nodes ...map[string]any) map[string]any {
	return map[string]any{"issues": map[string]any{
		"pageInfo": map[string]any{"hasNextPage": hasNext, "endCursor": "Y3Vyc29y"},
		"nodes":    nodes,
	}}
}

// closedServer answers each request with the pages it is told to, by alias.
func closedServer(t *testing.T, answer func(alias string, call int) any, queries *[]graphqlRequestBody) *httptest.Server {
	t.Helper()

	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		*queries = append(*queries, body)
		data := map[string]any{}
		for _, alias := range []string{"r0", "r1", "r2"} {
			if strings.Contains(body.Query, alias+":") {
				data[alias] = map[string]any{"issues": answer(alias, calls)}
			}
		}
		calls++
		writeJSON(t, w, map[string]any{"data": data})
	}))
	t.Cleanup(srv.Close)

	return srv
}

func pageIssues(page map[string]any) any { return page["issues"] }

func readClosed(t *testing.T, srv *httptest.Server, repos ...string) []dashboard.ClosedIssue {
	t.Helper()

	got, err := github.NewClient("test-token", "", srv.URL).ReadClosedIssues(t.Context(), repos, closedSince)
	require.NoError(t, err)

	return got
}

func TestReadClosedIssues_MapsAnIssueWithItsOwnTimes(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any {
		return pageIssues(closedPage(false, closedNode(5, "COMPLETED", "2026-12-03T10:00:00Z")))
	}, &queries)

	got := readClosed(t, srv, "alrayyes/a")

	require.Len(t, got, 1)
	assert.Equal(t, time.Date(2026, 12, 3, 10, 0, 0, 0, time.UTC), got[0].ClosedAt)
}

func TestReadClosedIssues_ReadsCreatedAtFromTheIssue(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any {
		return pageIssues(closedPage(false, closedNode(5, "COMPLETED", "2026-12-03T10:00:00Z")))
	}, &queries)

	got := readClosed(t, srv, "alrayyes/a")

	assert.Equal(t, time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC), got[0].CreatedAt)
}

func TestReadClosedIssues_NamesTheRepository(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any {
		return pageIssues(closedPage(false, closedNode(5, "COMPLETED", "2026-12-03T10:00:00Z")))
	}, &queries)

	assert.Equal(t, "alrayyes/a", readClosed(t, srv, "alrayyes/a")[0].Repo)
}

func TestReadClosedIssues_KeepsTheAuthor(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any {
		return pageIssues(closedPage(false, closedNode(5, "COMPLETED", "2026-12-03T10:00:00Z")))
	}, &queries)

	assert.Equal(t, "demo-a", readClosed(t, srv, "alrayyes/a")[0].Author)
}

func TestReadClosedIssues_KeepsTheAuthorsAvatar(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any {
		return pageIssues(closedPage(false, closedNode(5, "COMPLETED", "2026-12-03T10:00:00Z")))
	}, &queries)

	assert.Equal(t, "https://avatars.example.com/u/1", readClosed(t, srv, "alrayyes/a")[0].AuthorAvatarURL)
}

func TestReadClosedIssues_KeepsTheLabels(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any {
		return pageIssues(closedPage(false, closedNode(5, "COMPLETED", "2026-12-03T10:00:00Z")))
	}, &queries)

	assert.Equal(t, []dashboard.Label{{Name: "bug", Color: "d73a4a"}}, readClosed(t, srv, "alrayyes/a")[0].Labels)
}

func TestReadClosedIssues_AnIssueClosedAsNotPlannedSaysSo(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any {
		return pageIssues(closedPage(false, closedNode(5, "NOT_PLANNED", "2026-12-03T10:00:00Z")))
	}, &queries)

	assert.Equal(t, dashboard.CloseNotPlanned, readClosed(t, srv, "alrayyes/a")[0].CloseReason)
}

func TestReadClosedIssues_AnIssueClosedAsADuplicateIsNotPlanned(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any {
		return pageIssues(closedPage(false, closedNode(5, "DUPLICATE", "2026-12-03T10:00:00Z")))
	}, &queries)

	assert.Equal(t, dashboard.CloseNotPlanned, readClosed(t, srv, "alrayyes/a")[0].CloseReason)
}

func TestReadClosedIssues_AnIssueWithNoReasonWasCompleted(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any {
		return pageIssues(closedPage(false, closedNode(5, nil, "2026-12-03T10:00:00Z")))
	}, &queries)

	assert.Equal(t, dashboard.CloseCompleted, readClosed(t, srv, "alrayyes/a")[0].CloseReason)
}

func TestReadClosedIssues_LeavesOutAnIssueThatClosedBeforeTheStart(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any {
		return pageIssues(closedPage(false, closedNode(5, "COMPLETED", "2026-11-20T10:00:00Z")))
	}, &queries)

	assert.Empty(t, readClosed(t, srv, "alrayyes/a"))
}

func TestReadClosedIssues_AsksOnlyForClosedIssuesChangedSinceTheStart(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any { return pageIssues(closedPage(false)) }, &queries)

	readClosed(t, srv, "alrayyes/a")

	assert.Equal(t, "2026-12-01T00:00:00Z", queries[0].Variables["since"])
}

func TestReadClosedIssues_FiltersByClosedStateInTheQuery(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any { return pageIssues(closedPage(false)) }, &queries)

	readClosed(t, srv, "alrayyes/a")

	assert.Contains(t, queries[0].Query, "states: CLOSED")
}

func TestReadClosedIssues_SeveralRepositoriesShareOneRequest(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(string, int) any { return pageIssues(closedPage(false)) }, &queries)

	readClosed(t, srv, "alrayyes/a", "alrayyes/b", "alrayyes/c")

	assert.Len(t, queries, 1)
}

func TestReadClosedIssues_FollowsARepositorysNextPage(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(_ string, call int) any {
		if call == 0 {
			return pageIssues(closedPage(true, closedNode(5, "COMPLETED", "2026-12-03T10:00:00Z")))
		}

		return pageIssues(closedPage(false, closedNode(4, "COMPLETED", "2026-12-02T10:00:00Z")))
	}, &queries)

	assert.Len(t, readClosed(t, srv, "alrayyes/a"), 2)
}

func TestReadClosedIssues_TheNextPageAsksFromTheCursorTheLastGave(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(_ string, call int) any {
		return pageIssues(closedPage(call == 0))
	}, &queries)

	readClosed(t, srv, "alrayyes/a")

	assert.Equal(t, "Y3Vyc29y", queries[1].Variables["after0"])
}

func TestReadClosedIssues_OnlyARepositoryWithMoreIsAskedAgain(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := closedServer(t, func(alias string, call int) any {
		return pageIssues(closedPage(alias == "r0" && call == 0))
	}, &queries)

	readClosed(t, srv, "alrayyes/a", "alrayyes/b")

	assert.NotContains(t, queries[1].Query, "alrayyes", "the second request names only the one repository left, by alias")
}

func TestReadClosedIssues_ARepositoryGitHubCannotFindDoesNotFailTheRest(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"r0": nil,
				"r1": map[string]any{"issues": pageIssues(closedPage(false, closedNode(5, "COMPLETED", "2026-12-03T10:00:00Z")))},
			},
			"errors": []map[string]any{{"type": "NOT_FOUND", "path": []string{"r0"}, "message": "Could not resolve to a Repository"}},
		})
	}))
	t.Cleanup(srv.Close)

	assert.Len(t, readClosed(t, srv, "alrayyes/gone", "alrayyes/b"), 1)
}

func TestReadClosedIssues_ARepositoryThatFailedForAnotherReasonFailsTheRead(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data":   map[string]any{"r0": nil},
			"errors": []map[string]any{{"type": "RESOURCE_LIMITS_EXCEEDED", "path": []string{"r0"}, "message": "too many nodes"}},
		})
	}))
	t.Cleanup(srv.Close)

	_, err := github.NewClient("test-token", "", srv.URL).ReadClosedIssues(t.Context(), []string{"alrayyes/a"}, closedSince)

	assert.Error(t, err)
}
