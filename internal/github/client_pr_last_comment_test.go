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

// A pull request says who wrote its newest comment, conversation or review, so
// a client can tell whether the owner has answered (#8177). It comes out of the
// same query, not another call.
func TestFetch_SaysWhoCommentedLastOnAPullRequest(t *testing.T) {
	t.Parallel()

	by := func(at string, login any) map[string]any {
		var author any
		if login != nil {
			author = map[string]any{"login": login}
		}

		return map[string]any{"nodes": []map[string]any{{"createdAt": at, "author": author}}}
	}
	thread := func(at string, login any) map[string]any {
		return map[string]any{"isResolved": false, "comments": map[string]any{"totalCount": 2}, "newest": by(at, login)}
	}
	cases := []struct {
		name         string
		conversation any
		threads      []map[string]any
		wantBy       string
		wantCount    int
	}{
		{"a conversation comment is newest", by("2026-11-23T01:00:00Z", "maintainer"), []map[string]any{thread("2026-11-21T09:00:00Z", "stranger")}, "maintainer", 5},
		{"a review comment is newest", by("2026-11-20T10:00:00Z", "stranger"), []map[string]any{thread("2026-11-21T09:00:00Z", "maintainer")}, "maintainer", 5},
		{"a deleted commenter", by("2026-11-23T01:00:00Z", nil), nil, "", 3},
		{"a deleted commenter newer than a named one", by("2026-11-20T10:00:00Z", "stranger"), []map[string]any{thread("2026-11-21T09:00:00Z", nil)}, "", 5},
		{"a deleted review commenter newer than a named conversation one", by("2026-11-20T10:00:00Z", "maintainer"), []map[string]any{thread("2026-11-22T09:00:00Z", nil)}, "", 5},
		{"no comment", map[string]any{"nodes": []map[string]any{}}, nil, "", 3},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			node := pullRequestNode("CLEAN")
			pr := node["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]
			pr["comments"] = map[string]any{"totalCount": 3}
			pr["newestConversation"] = tc.conversation
			pr["reviewThreads"] = map[string]any{"nodes": tc.threads}

			var seenQuery string
			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
				if q := readGraphQLRequest(t, r).Query; !strings.Contains(q, "compare(") {
					seenQuery = q
				}
				writeJSON(t, w, reposQueryFixture(node))
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			result := github.NewClient("test-token", srv.URL).Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			got := result.PullRequests[0]
			assert.Equal(t, tc.wantBy, got.LastCommentBy)
			require.NotNil(t, got.CommentCount, "GitHub says how many comments there are")
			wantCount := tc.wantCount
			if len(tc.threads) == 0 {
				wantCount = 3
			}
			assert.Equal(t, wantCount, *got.CommentCount)
			assert.Contains(t, seenQuery, "author { login }")
		})
	}
}
