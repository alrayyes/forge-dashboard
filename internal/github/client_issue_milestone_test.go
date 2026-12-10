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

const milestoneURL = "https://github.com/alrayyes/a/milestone/3"

// Every issues selection asks for the milestone beside the issue, so it costs
// no request per issue. The counts are the scalar ones: a nested connection
// would be priced once for every issue.
const issueMilestoneSelection = `milestone \{\s*number\s+title\s+state\s+dueOn\s+url\s+openIssueCount\s+closedIssueCount\s*\}`

func wantMilestone() *dashboard.Milestone {
	due := "2026-03-31"

	return &dashboard.Milestone{
		Number: 3, Title: "v2.0", State: dashboard.MilestoneClosed, DueOn: &due,
		OpenCount: 2, ClosedCount: 5, URL: milestoneURL,
	}
}

func milestoneIssueNodes() []map[string]any {
	in := issueNode(1, "in a milestone")
	in["milestone"] = map[string]any{
		"number": 3, "title": "v2.0", "state": "CLOSED", "dueOn": "2026-03-31T00:00:00Z",
		"url": milestoneURL, "openIssueCount": 2, "closedIssueCount": 5,
	}
	out := issueNode(2, "in none")
	out["milestone"] = nil

	return []map[string]any{in, out}
}

func assertMilestones(t *testing.T, issues []dashboard.Issue) {
	t.Helper()
	require.Len(t, issues, 2)
	byNumber := map[int]*dashboard.Milestone{}
	for _, i := range issues {
		byNumber[i.Number] = i.Milestone
	}
	assert.Equal(t, wantMilestone(), byNumber[1])
	assert.Nil(t, byNumber[2])
}

func assertAsksForMilestone(t *testing.T, query string) {
	t.Helper()
	assert.Regexp(t, issueMilestoneSelection, strings.ReplaceAll(query, "\n", " "))
}

func TestFetch_CarriesTheIssueMilestone(t *testing.T) {
	t.Parallel()

	var query string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if q := readGraphQLRequest(t, r).Query; strings.Contains(q, "issues(") {
			query = q
		}
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 2, milestoneIssueNodes())))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	assertMilestones(t, result.Issues)
	assertAsksForMilestone(t, query)
}

// The first page and the pages after it have a selection each.
func TestFetchRepo_CarriesTheIssueMilestoneOnEveryPage(t *testing.T) {
	t.Parallel()

	var queries []string
	nodes := milestoneIssueNodes()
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
	assertMilestones(t, issues)
	require.Len(t, queries, 2)
	assertAsksForMilestone(t, queries[0])
	assertAsksForMilestone(t, queries[1])
}

func TestAppClient_Fetch_CarriesTheIssueMilestone(t *testing.T) {
	t.Parallel()

	var query string
	mux := http.NewServeMux()
	mux.HandleFunc(fmt.Sprintf("/app/installations/%d/access_tokens", testInstallationID), func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"token": "installation-token-value", "expires_at": time.Now().Add(time.Hour).UTC().Format(time.RFC3339)})
	})
	mux.HandleFunc("/installation/repositories", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 1, "repositories": []map[string]any{
			{"name": "a", "full_name": "alrayyes/a", "html_url": "https://github.com/alrayyes/a", "owner": map[string]any{"login": "alrayyes"}},
		}})
	})
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if q := readGraphQLRequest(t, r).Query; strings.Contains(q, "issues(") {
			query = q
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{
			"rateLimit": map[string]any{"limit": 5000, "cost": 1, "remaining": 4999, "resetAt": "2026-09-14T16:00:00Z"},
			"r0": map[string]any{
				"pullRequests": map[string]any{"nodes": []map[string]any{}},
				"issuesTotal":  map[string]any{"totalCount": 2},
				"issues":       map[string]any{"nodes": milestoneIssueNodes()},
			},
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	client, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, srv.URL)
	require.NoError(t, err)

	result := client.Fetch(t.Context())

	assertMilestones(t, result.Issues)
	assertAsksForMilestone(t, query)
}

func TestFetch_RESTFallback_CarriesTheIssueMilestone(t *testing.T) {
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
			{"number": 1, "title": "in a milestone", "milestone": map[string]any{
				"number": 3, "title": "v2.0", "state": "closed", "due_on": "2026-03-31T07:00:00Z",
				"html_url": milestoneURL, "open_issues": 9, "closed_issues": 11,
			}},
			{"number": 2, "title": "in none", "milestone": nil},
		})
	})
	// REST's own milestone counts include pull requests, so the closed issues
	// are counted by a search that asks for issues only.
	var search string
	mux.HandleFunc("/search/issues", func(w http.ResponseWriter, r *http.Request) {
		search = r.URL.Query().Get("q")
		writeJSON(t, w, map[string]any{"total_count": 5, "items": []map[string]any{}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	require.Len(t, result.Issues, 2)
	byNumber := map[int]*dashboard.Milestone{}
	for _, i := range result.Issues {
		byNumber[i.Number] = i.Milestone
	}
	require.NotNil(t, byNumber[1])
	assert.Equal(t, 1, byNumber[1].OpenCount, "the open issues the listing holds, pull requests left out")
	assert.Equal(t, 5, byNumber[1].ClosedCount)
	assert.Equal(t, `repo:alrayyes/a milestone:"v2.0" is:issue is:closed`, search)
	assert.Nil(t, byNumber[2])
}
