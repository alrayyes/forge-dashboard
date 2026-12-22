package github_test

import (
	"maps"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func linkedIssueNode(number int, title, state, repo string) map[string]any {
	return map[string]any{
		"number": number, "title": title, "state": state,
		"repository": map[string]any{"nameWithOwner": repo},
	}
}

func openIssueThread(extra map[string]any) map[string]any {
	thread := map[string]any{
		"state": "OPEN", "body": "x", "lastEditedAt": nil, "reactionGroups": []map[string]any{},
		"comments": map[string]any{"totalCount": 0, "nodes": []map[string]any{}},
	}
	maps.Copy(thread, extra)

	return thread
}

// The dialog lists an issue's sub-issues and blockers in the request that reads
// its description, so opening it costs the forge nothing extra.
func TestGetIssueDetails_ListsSubIssuesAndWhatBlocksThem(t *testing.T) {
	t.Parallel()

	blockedChild := linkedIssueNode(63, "Remember the last search", "OPEN", "alrayyes/a")
	blockedChild["issueDependenciesSummary"] = map[string]any{"blockedBy": 1}
	blockedChild["blockedBy"] = map[string]any{"nodes": []map[string]any{
		linkedIssueNode(62, "Load the list in pages", "OPEN", "alrayyes/a"),
	}}
	var queries []graphqlRequestBody
	srv := issueDetailsServer(t, openIssueThread(map[string]any{
		"subIssuesSummary": map[string]any{"total": 3, "completed": 1},
		"subIssues": map[string]any{"nodes": []map[string]any{
			linkedIssueNode(60, "Add tests", "CLOSED", "alrayyes/a"),
			blockedChild,
			linkedIssueNode(12, "Use it in the portal", "OPEN", "demo-lab/portal"),
		}},
		"blockedBy": map[string]any{"nodes": []map[string]any{
			linkedIssueNode(5, "Old blocker", "CLOSED", "alrayyes/a"),
			linkedIssueNode(9, "Ship the API", "OPEN", "alrayyes/other"),
		}},
	}), &queries)

	got, err := github.NewClient("test-token", srv.URL).GetIssueDetails(t.Context(), "alrayyes", "a", 46)

	require.NoError(t, err)
	require.Len(t, queries, 1, "no request of its own")
	flat := strings.Join(strings.Fields(queries[0].Query), " ")
	assert.Contains(t, flat, "subIssuesSummary { total completed }")
	assert.Contains(t, flat, "subIssues(first: 50)")
	assert.Contains(t, flat, "blockedBy(first: 50)")
	assert.Equal(t, &dashboard.SubIssueProgress{Done: 1, Total: 3}, got.SubIssueProgress)
	require.Len(t, got.SubIssues, 3)
	assert.Equal(t, dashboard.IssueLink{Repo: "alrayyes/a", Number: 60, Title: "Add tests", State: dashboard.IssueStateClosed}, got.SubIssues[0])
	assert.Equal(t, dashboard.IssueStateOpen, got.SubIssues[1].State)
	assert.Equal(t, &dashboard.BlockedBy{Open: 1, Blockers: []dashboard.Blocker{{Repo: "alrayyes/a", Number: 62}}}, got.SubIssues[1].BlockedBy,
		"a sub-issue says what blocks it")
	assert.Equal(t, "demo-lab/portal", got.SubIssues[2].Repo, "a sub-issue can live in another repository")
	assert.Equal(t, []dashboard.IssueLink{{Repo: "alrayyes/other", Number: 9, Title: "Ship the API", State: dashboard.IssueStateOpen}}, got.Blockers,
		"a closed blocker blocks nothing")
}

func TestGetIssueDetails_AnIssueWithNoneListsNone(t *testing.T) {
	t.Parallel()

	srv := issueDetailsServer(t, openIssueThread(map[string]any{
		"subIssuesSummary": map[string]any{"total": 0, "completed": 0},
		"subIssues":        map[string]any{"nodes": []map[string]any{}},
		"blockedBy":        map[string]any{"nodes": []map[string]any{}},
	}), nil)

	got, err := github.NewClient("test-token", srv.URL).GetIssueDetails(t.Context(), "alrayyes", "a", 46)

	require.NoError(t, err)
	assert.Nil(t, got.SubIssueProgress)
	assert.Empty(t, got.SubIssues)
	assert.Empty(t, got.Blockers)
}
