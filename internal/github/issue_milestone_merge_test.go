package github_test

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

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

	client := github.NewClient("test-token", "", srv.URL)
	client.Fetch(t.Context())

	result := client.Fetch(t.Context())

	require.Len(t, result.Issues, 2)
	for _, i := range result.Issues {
		require.NotNil(t, i.Milestone)
		assert.Equal(t, 4, i.Milestone.OpenCount, "issue %d", i.Number)
	}
}
