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

	result := github.NewClient("test-token", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, &dashboard.PullRequestMilestone{Number: 3, Title: "v2.0"}, result.PullRequests[0].Milestone)
	assert.Regexp(t, `milestone \{\s*number\s+title\s*\}`, query)
}
