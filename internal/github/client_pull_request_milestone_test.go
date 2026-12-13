package github_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// #7198: a pull request row names its milestone, so every pull request
// selection asks for it beside the pull request.
func TestFetch_CarriesThePullRequestMilestone(t *testing.T) {
	t.Parallel()

	var query string
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if q := readGraphQLRequest(t, r).Query; strings.Contains(q, "pullRequests(") {
			query = q
		}
		node := pullRequestNode("CLEAN")
		node["pullRequests"].(map[string]any)["nodes"].([]map[string]any)[0]["milestone"] = map[string]any{
			"number": 3, "title": "v2.0",
		}
		writeJSON(t, w, reposQueryFixture(node))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, &dashboard.PullRequestMilestone{Number: 3, Title: "v2.0"}, result.PullRequests[0].Milestone)
	assert.Regexp(t, `milestone \{\s*number\s+title\s*\}`, query)
}

func TestFetch_RESTFallback_CarriesThePullRequestMilestone(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"}}})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{
			{"number": 1, "title": "in a milestone", "milestone": map[string]any{"number": 3, "title": "v2.0"}},
			{"number": 2, "title": "in none", "milestone": nil},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 2)
	byNumber := map[int]*dashboard.PullRequestMilestone{}
	for _, p := range result.PullRequests {
		byNumber[p.Number] = p.Milestone
	}
	assert.Equal(t, &dashboard.PullRequestMilestone{Number: 3, Title: "v2.0"}, byNumber[1])
	assert.Nil(t, byNumber[2])
}
