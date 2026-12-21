package github_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newestComment(login, at string) map[string]any {
	return map[string]any{"totalCount": 3, "nodes": []map[string]any{{"createdAt": at, "author": map[string]any{"login": login}}}}
}

// An issue says who wrote its newest comment and when, so a client can tell
// whether the owner has answered. It comes out of the same query, not another
// call.
func TestFetch_SaysWhoCommentedLastOnAnIssue(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		newest  any
		wantBy  string
		wantAt  string
		hasTime bool
		count   int
	}{
		"a comment":           {newestComment("maintainer", "2026-12-18T10:00:00Z"), "maintainer", "2026-12-18T10:00:00Z", true, 3},
		"no comments":         {map[string]any{"totalCount": 0, "nodes": []map[string]any{}}, "", "", false, 0},
		"a deleted commenter": {map[string]any{"totalCount": 1, "nodes": []map[string]any{{"createdAt": "2026-12-18T10:00:00Z", "author": nil}}}, "", "2026-12-18T10:00:00Z", true, 1},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			var queries []string
			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
				queries = append(queries, readGraphQLRequest(t, r).Query)
				node := issueNode(1, "first")
				node["newestComment"] = tc.newest
				writeJSON(t, w, reposPage(repoNodeWithIssues("a", 1, []map[string]any{node})))
			})
			srv := httptest.NewServer(mux)
			t.Cleanup(srv.Close)

			result := github.NewClient("test-token", srv.URL).Fetch(t.Context())

			require.Len(t, result.Issues, 1)
			assert.Equal(t, tc.wantBy, result.Issues[0].LastCommentBy)
			if tc.hasTime {
				require.NotNil(t, result.Issues[0].LastCommentAt)
				assert.Equal(t, tc.wantAt, result.Issues[0].LastCommentAt.UTC().Format("2006-01-02T15:04:05Z"))
			} else {
				assert.Nil(t, result.Issues[0].LastCommentAt)
			}
			require.NotNil(t, result.Issues[0].CommentCount)
			assert.Equal(t, tc.count, *result.Issues[0].CommentCount)
			assert.Contains(t, strings.Join(queries, "\n"), "newestComment: comments(last: 1)")
		})
	}
}

// The changed-repo path swaps rows in for the full fetch, so it reads the
// same fact.
func TestFetchRepo_SaysWhoCommentedLastOnAnIssue(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		node := issueNode(1, "first")
		node["newestComment"] = newestComment("maintainer", "2026-12-18T10:00:00Z")
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"pullRequests": map[string]any{"nodes": []map[string]any{}},
			"issues":       map[string]any{"nodes": []map[string]any{node}},
		}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	_, issues, err := github.NewClient("test-token", srv.URL).FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, issues, 1)
	assert.Equal(t, "maintainer", issues[0].LastCommentBy)
}
