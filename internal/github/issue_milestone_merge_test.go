package github_test

import (
	"io"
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

func issueInMilestone(number, openCount int) map[string]any {
	n := maps.Clone(issueNode(number, "in a milestone"))
	n["milestone"] = map[string]any{"number": 3, "title": "v2", "state": "OPEN", "openIssueCount": openCount}

	return n
}

// A since-filtered poll carries only the issues that changed, and with each one
// its milestone as it is now. The untouched issues of that milestone take it
// too, or two rows of one milestone would show different counts.
func TestFetch_DeltaMilestone_ReachesTheUnchangedSiblings(t *testing.T) {
	t.Parallel()

	var polls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		nodes := []map[string]any{issueInMilestone(1, 3), issueInMilestone(2, 3)}
		if polls.Add(1) > 1 {
			nodes = []map[string]any{issueInMilestone(1, 4)}
		}
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 2, nodes)))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", srv.URL)
	client.Fetch(t.Context())

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.Len(t, result.Issues, 2)
	for _, i := range result.Issues {
		require.NotNil(t, i.Milestone)
		assert.Equal(t, 4, i.Milestone.OpenCount, "issue %d", i.Number)
	}
}

// A pull request closing, joining or leaving a milestone changes its counts
// but no issue's updatedAt, so a poll's delta can be empty while the counts
// moved. The repo's own milestones, read in the same query, carry them.
func TestFetch_PullRequestOnlyMilestoneChange_UpdatesTheIssueCounts(t *testing.T) {
	t.Parallel()

	var polls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		repo := repoNodeWithIssues("a", 2, []map[string]any{issueInMilestone(1, 3), issueInMilestone(2, 3)})
		if polls.Add(1) > 1 {
			repo = repoNodeWithIssues("a", 2, []map[string]any{})
		}
		repo["milestones"] = map[string]any{"nodes": []map[string]any{
			{"number": 3, "title": "v2", "state": "OPEN", "openIssueCount": int(2 + polls.Load()), "closedIssueCount": 1},
		}}
		writeJSON(t, w, reposPage(repo))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", srv.URL)
	client.Fetch(t.Context())

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.Len(t, result.Issues, 2)
	for _, i := range result.Issues {
		require.NotNil(t, i.Milestone)
		assert.Equal(t, 4, i.Milestone.OpenCount, "issue %d", i.Number)
		assert.Equal(t, 1, i.Milestone.ClosedCount, "issue %d", i.Number)
	}
}

// The counts come with the poll's own query: no request per issue.
func TestFetch_RepoQueryAsksForTheMilestoneCounts(t *testing.T) {
	t.Parallel()

	var body atomic.Value
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		body.Store(string(b))
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 0, nil)))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	github.NewClient("test-token", srv.URL).Fetch(t.Context())

	assert.Regexp(t, `milestones\(first: \d+\)`, body.Load())
}
