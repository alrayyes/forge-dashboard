package github_test

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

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

// Deleting a label or a milestone may move no issue's updatedAt, so a full pass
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

// A full pass whose read of a long list fails shows the rows it had, but the
// repository stays unread: the next since-filtered read still has to report
// an edit made to an older issue before that pass.
func TestFetch_FullPass_AFailedReadOfALongListIsAskedAgain(t *testing.T) {
	t.Parallel()

	var failing atomic.Bool
	var editedAt atomic.Pointer[time.Time]
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if _, single := body.Variables["owner"]; single {
			if failing.Load() {
				w.WriteHeader(http.StatusInternalServerError)

				return
			}
			writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
				"pullRequests": map[string]any{"nodes": []map[string]any{}},
				"issues":       map[string]any{"nodes": []map[string]any{issueNode(1, "newest"), issueNode(2, "older")}},
			}}})

			return
		}
		// Unfiltered, the page holds only the newest of the two. Filtered,
		// it holds the older one if it changed since.
		nodes := []map[string]any{issueNode(1, "newest")}
		if raw, ok := body.Variables["since"].(string); ok {
			nodes = []map[string]any{}
			since, err := time.Parse(time.RFC3339Nano, raw)
			assert.NoError(t, err)
			if at := editedAt.Load(); at != nil && !at.Before(since) {
				nodes = append(nodes, issueNode(2, "edited"))
			}
		}
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 2, nodes)))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", srv.URL)
	require.Len(t, client.Fetch(t.Context()).Issues, 2)

	now := time.Now().UTC()
	editedAt.Store(&now)
	// since is sent in whole seconds, so the failed pass must start in a
	// later one than the edit.
	time.Sleep(1100 * time.Millisecond)
	failing.Store(true)
	assert.ElementsMatch(t, []string{"newest", "older"}, issueTitles(client.Fetch(t.Context()).Issues))
	failing.Store(false)

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.ElementsMatch(t, []string{"newest", "edited"}, issueTitles(result.Issues))
}

// With a webhook, a repository the probe says is unchanged is skipped. One
// whose full read failed is fetched again all the same.
func TestFetch_FullPass_AFailedReadOfALongListIsNotSkippedNextTime(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a")
	s.longList = true
	client := s.client()
	client.Fetch(t.Context())
	s.failSingle.Store(true)
	require.Len(t, client.Fetch(t.Context()).Issues, 2)
	s.reset()

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Empty(t, result.Unchanged)
	assert.Equal(t, 1, s.listings, "every repo is to be read, so the account-wide query")
}

func issueTitles(issues []dashboard.Issue) []string {
	titles := make([]string, 0, len(issues))
	for _, i := range issues {
		titles = append(titles, i.Title)
	}

	return titles
}
