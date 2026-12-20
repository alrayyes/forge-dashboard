package github_test

import (
	"fmt"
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

// The author selection asks what sort of account wrote the item, and the item
// asks how GitHub ties the author to the repository. The mocks answer either
// way, so the query text is checked too.
const (
	issueOutsideSelection = `issues\(.*?authorAssociation.*?__typename`
	pullOutsideSelection  = `pullRequests\(.*?authorAssociation.*?__typename`
)

func outsideIssueNode(association, typename string) map[string]any {
	node := issueNode(1, "first")
	node["authorAssociation"] = association
	node["author"] = map[string]any{"login": "someone", "__typename": typename}

	return node
}

func outsidePullNode(association, typename string) map[string]any {
	node := pullRequestNode("CLEAN")["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]
	node["authorAssociation"] = association
	node["author"] = map[string]any{"login": "someone", "__typename": typename}

	return node
}

func assertSelects(t *testing.T, queries []string, patterns ...string) {
	t.Helper()

	all := strings.ReplaceAll(strings.Join(queries, "\n"), "\n", " ")
	for _, p := range patterns {
		assert.Regexp(t, p, all)
	}
}

func TestFetch_SaysWhoWroteEachItem(t *testing.T) {
	t.Parallel()

	var queries []string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		queries = append(queries, readGraphQLRequest(t, r).Query)
		repo := repoNodeWithIssues("a", 1, []map[string]any{outsideIssueNode("FIRST_TIME_CONTRIBUTOR", "User")})
		repo["pullRequests"] = map[string]any{"nodes": []map[string]any{outsidePullNode("NONE", "Bot")}}
		writeJSON(t, w, reposPage(repo))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", srv.URL).Fetch(t.Context())

	require.Len(t, result.Issues, 1)
	require.Len(t, result.PullRequests, 1)
	assert.True(t, result.Issues[0].FirstContribution)
	assert.False(t, result.Issues[0].AuthorIsBot)
	assert.False(t, result.PullRequests[0].FirstContribution)
	assert.True(t, result.PullRequests[0].AuthorIsBot)
	assertSelects(t, queries, issueOutsideSelection, pullOutsideSelection)
}

// A webhook refresh swaps one repo's rows in for the last full fetch, so its
// own queries have to read the same facts.
func TestFetchRepo_SaysWhoWroteEachItem(t *testing.T) {
	t.Parallel()

	var queries []string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		queries = append(queries, readGraphQLRequest(t, r).Query)
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"pullRequests": map[string]any{"nodes": []map[string]any{outsidePullNode("FIRST_TIMER", "User")}},
			"issues":       map[string]any{"nodes": []map[string]any{outsideIssueNode("NONE", "Bot")}},
		}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	pulls, issues, err := github.NewClient("test-token", srv.URL).FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, pulls, 1)
	require.Len(t, issues, 1)
	assert.True(t, pulls[0].FirstContribution)
	assert.True(t, issues[0].AuthorIsBot)
	assert.False(t, issues[0].FirstContribution)
	assertSelects(t, queries, issueOutsideSelection, pullOutsideSelection)
}

func TestAppClient_Fetch_SaysWhoWroteEachItem(t *testing.T) {
	t.Parallel()

	var queries []string
	mux := http.NewServeMux()
	mux.HandleFunc(fmt.Sprintf("/app/installations/%d/access_tokens", testInstallationID), func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"token": "installation-token-value", "expires_at": time.Now().Add(time.Hour).UTC().Format(time.RFC3339)})
	})
	mux.HandleFunc("/installation/repositories", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 1, "repositories": []map[string]any{
			{"name": "repo-one", "full_name": "alrayyes/repo-one", "html_url": "https://github.com/alrayyes/repo-one", "owner": map[string]any{"login": "alrayyes"}},
		}})
	})
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		queries = append(queries, readGraphQLRequest(t, r).Query)
		writeJSON(t, w, map[string]any{"data": map[string]any{
			"rateLimit": map[string]any{"limit": 5000, "cost": 1, "remaining": 4999, "resetAt": "2026-09-14T16:00:00Z"},
			"r0": map[string]any{
				"pullRequests": map[string]any{"nodes": []map[string]any{outsidePullNode("FIRST_TIME_CONTRIBUTOR", "User")}},
				"issuesTotal":  map[string]any{"totalCount": 1},
				"issues":       map[string]any{"nodes": []map[string]any{outsideIssueNode("NONE", "Bot")}},
			},
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	client, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, srv.URL)
	require.NoError(t, err)

	result := client.Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	require.Len(t, result.Issues, 1)
	assert.True(t, result.PullRequests[0].FirstContribution)
	assert.True(t, result.Issues[0].AuthorIsBot)
	assertSelects(t, queries, issueOutsideSelection, pullOutsideSelection)
}

// The milestone dialog draws the same rows, so its own query reads the facts.
func TestGetMilestoneIssues_SaysWhoWroteEachItem(t *testing.T) {
	t.Parallel()

	var queries []string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		queries = append(queries, readGraphQLRequest(t, r).Query)
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"milestone": map[string]any{
				"number": 3, "title": "v1", "url": "https://github.com/alrayyes/a/milestone/3",
				"open":   map[string]any{"totalCount": 1},
				"closed": map[string]any{"totalCount": 0},
				"issues": map[string]any{"pageInfo": map[string]any{}, "nodes": []map[string]any{outsideIssueNode("FIRST_TIMER", "Bot")}},
			},
		}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	read, err := github.NewClient("test-token", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	require.Len(t, read.Items, 1)
	assert.True(t, read.Items[0].FirstContribution)
	assert.True(t, read.Items[0].AuthorIsBot)
	assertSelects(t, queries, issueOutsideSelection)
}
