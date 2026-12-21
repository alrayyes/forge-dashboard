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

// The open count is a scalar on the issue, and the first few blockers ride the
// same page, so naming them costs no request. GitHub's list can't be filtered
// by state, so a closed blocker comes back and is dropped here.
const (
	blockedByCountSelection    = `issueDependenciesSummary \{\s*blockedBy\s*\}`
	blockedByBlockersSelection = `blockedBy\(first: 3\) \{\s*nodes \{\s*number\s+state\s+repository \{\s*nameWithOwner\s*\}`
)

func blockerNode(number int, state, repo string) map[string]any {
	return map[string]any{"number": number, "state": state, "repository": map[string]any{"nameWithOwner": repo}}
}

func blockedByNodes() []map[string]any {
	blocked := issueNode(1, "blocked")
	blocked["issueDependenciesSummary"] = map[string]any{"blockedBy": 2}
	blocked["blockedBy"] = map[string]any{"nodes": []map[string]any{
		blockerNode(5, "CLOSED", "alrayyes/a"),
		blockerNode(46, "OPEN", "alrayyes/a"),
		blockerNode(9, "OPEN", "alrayyes/other"),
	}}
	free := issueNode(2, "free")
	free["issueDependenciesSummary"] = map[string]any{"blockedBy": 0}
	free["blockedBy"] = map[string]any{"nodes": []map[string]any{blockerNode(7, "CLOSED", "alrayyes/a")}}

	return []map[string]any{blocked, free}
}

func assertBlockedBy(t *testing.T, issues []dashboard.Issue) {
	t.Helper()
	require.Len(t, issues, 2)
	byNumber := map[int]*dashboard.BlockedBy{}
	for _, i := range issues {
		byNumber[i.Number] = i.BlockedBy
	}
	assert.Equal(t, &dashboard.BlockedBy{Open: 2, Blockers: []dashboard.Blocker{
		{Repo: "alrayyes/a", Number: 46},
		{Repo: "alrayyes/other", Number: 9},
	}}, byNumber[1])
	assert.Nil(t, byNumber[2], "a closed blocker blocks nothing")
}

func assertAsksForBlockedBy(t *testing.T, query string) {
	t.Helper()
	flat := strings.ReplaceAll(query, "\n", " ")
	assert.Regexp(t, blockedByCountSelection, flat)
	assert.Regexp(t, blockedByBlockersSelection, flat)
}

func TestFetch_CarriesWhatBlocksAnIssue(t *testing.T) {
	t.Parallel()

	var query string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if q := readGraphQLRequest(t, r).Query; strings.Contains(q, "issues(") {
			query = q
		}
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 2, blockedByNodes())))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", srv.URL).Fetch(t.Context())

	assertBlockedBy(t, result.Issues)
	assertAsksForBlockedBy(t, query)
}

func TestAppClient_Fetch_CarriesWhatBlocksAnIssue(t *testing.T) {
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
			"issues":       map[string]any{"nodes": blockedByNodes()},
		}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	client, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, srv.URL)
	require.NoError(t, err)

	result := client.Fetch(t.Context())

	assertBlockedBy(t, result.Issues)
	assertAsksForBlockedBy(t, query)
}

func TestFetchRepo_CarriesWhatBlocksAnIssueOnEveryPage(t *testing.T) {
	t.Parallel()

	var queries []string
	nodes := blockedByNodes()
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

	_, issues, err := github.NewClient("test-token", srv.URL).FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	assertBlockedBy(t, issues)
	require.Len(t, queries, 2)
	assertAsksForBlockedBy(t, queries[0])
	assertAsksForBlockedBy(t, queries[1])
}

// A blocker the first three don't show still counts, so the row can say so.
func TestFetch_ABlockerPastTheFirstThreeStillCounts(t *testing.T) {
	t.Parallel()

	issue := issueNode(1, "blocked")
	issue["issueDependenciesSummary"] = map[string]any{"blockedBy": 4}
	issue["blockedBy"] = map[string]any{"nodes": []map[string]any{
		blockerNode(1, "CLOSED", "alrayyes/a"), blockerNode(2, "CLOSED", "alrayyes/a"), blockerNode(3, "CLOSED", "alrayyes/a"),
	}}
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 1, []map[string]any{issue})))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", srv.URL).Fetch(t.Context())

	require.Len(t, result.Issues, 1)
	assert.Equal(t, &dashboard.BlockedBy{Open: 4}, result.Issues[0].BlockedBy)
}

func TestGetMilestoneIssues_CarriesWhatBlocksAnIssue(t *testing.T) {
	t.Parallel()

	blocked := milestoneIssueNode(1, "OPEN", []map[string]any{})
	blocked["issueDependenciesSummary"] = map[string]any{"blockedBy": 1}
	blocked["blockedBy"] = map[string]any{"nodes": []map[string]any{blockerNode(46, "OPEN", "alrayyes/a")}}
	var queries []graphqlRequestBody
	srv := milestoneIssuesServer(t, sampleMilestoneNode([]map[string]any{blocked}, false), &queries)

	got, err := github.NewClient("test-token", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	require.Len(t, got.Items, 1)
	assert.Equal(t, &dashboard.BlockedBy{Open: 1, Blockers: []dashboard.Blocker{{Repo: "alrayyes/a", Number: 46}}}, got.Items[0].BlockedBy)
	assertAsksForBlockedBy(t, queries[0].Query)
}
