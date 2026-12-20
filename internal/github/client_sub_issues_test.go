package github_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The counts are two scalars on the issue itself, so they cost no request and
// no extra node per issue.
const subIssuesSelection = `subIssuesSummary \{\s*total\s+completed\s*\}`

// sinceFilter marks the queries that read only the issues changed since the
// last poll.
const sinceFilter = "filterBy: {since: $since}"

func subIssueNodes() []map[string]any {
	parent := issueNode(1, "has sub-issues")
	parent["subIssuesSummary"] = map[string]any{"total": 7, "completed": 3}
	childless := issueNode(2, "has none")
	childless["subIssuesSummary"] = map[string]any{"total": 0, "completed": 0}

	return []map[string]any{parent, childless}
}

func assertSubIssues(t *testing.T, issues []dashboard.Issue) {
	t.Helper()
	require.Len(t, issues, 2)
	byNumber := map[int]*dashboard.SubIssueProgress{}
	for _, i := range issues {
		byNumber[i.Number] = i.SubIssues
	}
	assert.Equal(t, &dashboard.SubIssueProgress{Done: 3, Total: 7}, byNumber[1])
	assert.Nil(t, byNumber[2])
}

func assertAsksForSubIssues(t *testing.T, query string) {
	t.Helper()
	assert.Regexp(t, subIssuesSelection, strings.ReplaceAll(query, "\n", " "))
}

func TestFetch_CarriesTheSubIssueCounts(t *testing.T) {
	t.Parallel()

	var query string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if q := readGraphQLRequest(t, r).Query; strings.Contains(q, "issues(") {
			query = q
		}
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 2, subIssueNodes())))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	assertSubIssues(t, result.Issues)
	assertAsksForSubIssues(t, query)
	assert.Contains(t, query, sinceFilter)
}

// An App installation reads its repositories in batches, through a query of its
// own.
func TestAppClient_Fetch_CarriesTheSubIssueCounts(t *testing.T) {
	t.Parallel()

	var query string
	mux := http.NewServeMux()
	mux.HandleFunc(fmt.Sprintf("/app/installations/%d/access_tokens", testInstallationID), func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"token": "installation-token-value", "expires_at": time.Now().Add(time.Hour).UTC().Format(time.RFC3339)})
	})
	mux.HandleFunc("/installation/repositories", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 1, "repositories": []map[string]any{
			{"name": "a", "full_name": "alrayyes/a", "owner": map[string]any{"login": "alrayyes"}},
		}})
	})
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if q := readGraphQLRequest(t, r).Query; strings.Contains(q, "issues(") {
			query = q
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"r0": map[string]any{
			"pullRequests": map[string]any{"nodes": []map[string]any{}},
			"issues":       map[string]any{"nodes": subIssueNodes()},
		}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	client, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, srv.URL)
	require.NoError(t, err)

	result := client.Fetch(t.Context())

	assertSubIssues(t, result.Issues)
	assertAsksForSubIssues(t, query)
	assert.Contains(t, query, sinceFilter)
}

// The first page and the pages after it have a selection each.
func TestFetchRepo_CarriesTheSubIssueCountsOnEveryPage(t *testing.T) {
	t.Parallel()

	var queries []string
	nodes := subIssueNodes()
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		queries = append(queries, readGraphQLRequest(t, r).Query)
		page := len(queries)
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"pullRequests": map[string]any{"nodes": []map[string]any{}},
			"issues": map[string]any{
				"pageInfo": map[string]any{"hasNextPage": page == 1, "endCursor": strconv.Itoa(page)},
				"nodes":    nodes[page-1 : page],
			},
		}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	_, issues, err := github.NewClient("test-token", "", srv.URL).FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	assertSubIssues(t, issues)
	require.Len(t, queries, 2)
	assertAsksForSubIssues(t, queries[0])
	assertAsksForSubIssues(t, queries[1])
}

func TestFetch_RESTFallback_CarriesTheSubIssueCounts(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"}}})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{
			{"number": 1, "title": "has sub-issues", "sub_issues_summary": map[string]any{"total": 7, "completed": 3}},
			{"number": 2, "title": "has none"},
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	assertSubIssues(t, result.Issues)
}

func TestGetMilestoneIssues_CarriesTheSubIssueCounts(t *testing.T) {
	t.Parallel()

	parent := milestoneIssueNode(1, "OPEN", []map[string]any{})
	parent["subIssuesSummary"] = map[string]any{"total": 7, "completed": 3}
	var queries []graphqlRequestBody
	srv := milestoneIssuesServer(t, sampleMilestoneNode([]map[string]any{parent}, false), &queries)

	got, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	require.Len(t, got.Items, 1)
	assert.Equal(t, &dashboard.SubIssueProgress{Done: 3, Total: 7}, got.Items[0].SubIssues)
	assertAsksForSubIssues(t, queries[0].Query)
}
