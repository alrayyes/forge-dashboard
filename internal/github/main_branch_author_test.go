package github_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const avatarAddress = "https://avatars.githubusercontent.com/u/1?v=4"

// countedFetch runs a Fetch against srv's handler and says how many requests it
// took to build the single default-branch row.
func countedFetch(t *testing.T, srv *httptest.Server) (dashboard.MainBranch, int) {
	t.Helper()

	var requests atomic.Int32
	inner := srv.Config.Handler
	counting := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		inner.ServeHTTP(w, r)
	}))
	t.Cleanup(counting.Close)

	result := github.NewClient("test-token", counting.URL).Fetch(t.Context())
	require.Len(t, result.MainBranches, 1)

	return result.MainBranches[0], int(requests.Load())
}

// The avatar is on the Git actor and the profile comes from the linked
// account's login, both on the node the query already selects (#8458).
func TestFetch_MainBranch_TheCommitCarriesItsAuthorsAvatarAndProfile(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		author      any
		avatar, url string
	}{
		"an account": {
			author: map[string]any{"name": "Ada", "avatarUrl": avatarAddress, "user": map[string]any{"login": "ada"}},
			avatar: avatarAddress, url: "https://github.com/ada",
		},
		"no account matched": {
			author: map[string]any{"name": "Ada", "avatarUrl": avatarAddress, "user": nil},
			avatar: avatarAddress,
		},
		"no picture given": {
			author: map[string]any{"name": "Ada", "user": nil},
		},
		"no author": {author: nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ref := branchRef(rollupOf("SUCCESS", map[string]int{"SUCCESS": 1}))
			ref["target"].(map[string]any)["author"] = tc.author

			row, query := tokenFetchWith(t, ref)

			require.NotNil(t, row.Commit)
			assert.Equal(t, tc.avatar, row.Commit.AuthorAvatarURL)
			assert.Equal(t, tc.url, row.Commit.AuthorURL)
			assert.Contains(t, query, "author {")
			assert.Contains(t, query, "avatarUrl")

			body, err := json.Marshal(row.Commit)
			require.NoError(t, err)
			assert.Contains(t, string(body), `"authorAvatarUrl":`, "sent even when empty")
			assert.Contains(t, string(body), `"authorUrl":`, "sent even when empty")
		})
	}
}

// A row found by the walk-back past a skip ci commit reads the same fields, and
// neither path costs a request more than before.
func TestFetch_MainBranch_TheAuthorCostsNoExtraRequest(t *testing.T) {
	t.Parallel()

	author := map[string]any{"name": "Ada", "avatarUrl": avatarAddress, "user": map[string]any{"login": "ada"}}
	for name, tc := range map[string]struct {
		skipCI   bool
		requests int
	}{
		"the newest commit":          {requests: 2},
		"the walk-back past skip ci": {skipCI: true, requests: 5},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			checked := commitOf(fmt.Sprintf("%040d", 2), "fix: a thing", passingRollup())
			checked["author"] = author
			head := checked
			if tc.skipCI {
				head = commitOf(fmt.Sprintf("%040d", 1), "chore(release): 1.0.0 [skip ci]", nil)
			}
			var lookupQueries strings.Builder
			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
				req := readGraphQLRequest(t, r)
				data := map[string]any{"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"}}
				if lookupAnswer(req, data, func(string) []map[string]any { return []map[string]any{head, checked} }) {
					lookupQueries.WriteString(req.Query)
				} else {
					ref := branchRef(nil)
					ref["target"] = head
					data["viewer"] = map[string]any{"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes": []map[string]any{{
							"name": "a", "url": "https://github.com/alrayyes/a", "viewerPermission": "WRITE",
							"owner":            map[string]any{"login": "alrayyes"},
							"pullRequests":     map[string]any{"nodes": []map[string]any{}},
							"issues":           map[string]any{"nodes": []map[string]any{}},
							"defaultBranchRef": ref,
						}},
					}}
				}
				writeJSON(t, w, map[string]any{"data": data})
			})
			srv := httptest.NewServer(mux)
			t.Cleanup(srv.Close)

			row, requests := countedFetch(t, srv)

			assert.Equal(t, avatarAddress, row.Commit.AuthorAvatarURL)
			assert.Equal(t, "https://github.com/ada", row.Commit.AuthorURL)
			assert.Equal(t, tc.requests, requests)
			if tc.skipCI {
				assert.Contains(t, lookupQueries.String(), "avatarUrl")
			}
		})
	}
}
