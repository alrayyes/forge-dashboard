package github_test

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func labelledIssue(number int) map[string]any {
	n := maps.Clone(issueInMilestone(number, 1))
	n["labels"] = map[string]any{"nodes": []map[string]any{{"name": "wontfix", "color": "ffffff"}}}

	return n
}

// Deleting a label or a milestone moves no issue's updatedAt, so a full pass
// has to ask for every open issue, not only the changed ones (#9215).
func TestFetch_FullPass_DropsADeletedLabelAndMilestone(t *testing.T) {
	t.Parallel()

	var deleted atomic.Bool
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		nodes := []map[string]any{labelledIssue(1)}
		switch {
		case !deleted.Load():
		case readGraphQLRequest(t, r).Variables["since"] != nil:
			nodes = []map[string]any{}
		default:
			nodes = []map[string]any{issueNode(1, "in a milestone")}
		}
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 1, nodes)))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", srv.URL)
	client.Fetch(t.Context())
	deleted.Store(true)

	kept := client.Fetch(dashboard.WithIncremental(t.Context()))
	require.Len(t, kept.Issues, 1)
	assert.NotEmpty(t, kept.Issues[0].Labels, "an incremental refresh reads only what changed")

	result := client.Fetch(t.Context())

	require.Len(t, result.Issues, 1)
	assert.Empty(t, result.Issues[0].Labels)
	assert.Nil(t, result.Issues[0].Milestone)
}

// A repository with more open issues than a page is read on its own on a full
// pass. When that read fails, its rows stay as they were.
func TestFetch_FullPass_AFailedReadOfALongListKeepsItsRows(t *testing.T) {
	t.Parallel()

	var failing atomic.Bool
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if _, single := readGraphQLRequest(t, r).Variables["owner"]; single {
			if failing.Load() {
				w.WriteHeader(http.StatusInternalServerError)

				return
			}
			writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
				"pullRequests": map[string]any{"nodes": []map[string]any{}},
				"issues":       map[string]any{"nodes": []map[string]any{issueNode(1, "first"), issueNode(2, "second")}},
			}}})

			return
		}
		// The page holds one of the two.
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 2, []map[string]any{issueNode(1, "first")})))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", srv.URL)
	require.Len(t, client.Fetch(t.Context()).Issues, 2)
	failing.Store(true)

	result := client.Fetch(t.Context())

	assert.Len(t, result.Issues, 2)
}
