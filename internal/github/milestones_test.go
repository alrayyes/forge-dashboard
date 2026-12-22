package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func milestoneListNode(number int, state, title string, open, closed int, due any) map[string]any {
	return map[string]any{
		"number": number, "title": title, "state": state, "dueOn": due, "description": "About " + title,
		"url":       "https://github.com/alrayyes/a/milestone/" + map[bool]string{true: "3", false: "4"}[number == 3],
		"updatedAt": "2026-11-30T12:00:00Z", "createdAt": "2026-09-01T08:00:00Z",
		"open": map[string]any{"totalCount": open}, "closed": map[string]any{"totalCount": closed},
	}
}

// Every milestone is listed, open and closed, page after page, with issue-only
// counts.
func TestListMilestones_FollowsEveryPage(t *testing.T) {
	t.Parallel()
	var bodies []graphqlRequestBody
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		bodies = append(bodies, body)
		page := map[string]any{"pageInfo": map[string]any{"hasNextPage": len(bodies) == 1, "endCursor": "Y3Vyc29y"}}
		if len(bodies) == 1 {
			page["nodes"] = []map[string]any{milestoneListNode(3, "OPEN", "v1", 4, 7, "2026-12-31T00:00:00Z")}
		} else {
			page["nodes"] = []map[string]any{milestoneListNode(4, "CLOSED", "empty", 0, 2, nil)}
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{"milestones": page}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	got, err := github.NewClient("test-token", srv.URL).ListMilestones(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	require.Len(t, bodies, 2)
	assert.Equal(t, "Y3Vyc29y", bodies[1].Variables["after"])
	assert.Equal(t, []dashboard.RepoMilestone{
		{
			Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 3, Title: "v1", Description: "About v1",
			State: dashboard.MilestoneOpen, DueOn: "2026-12-31", OpenCount: 4, ClosedCount: 7,
			URL: "https://github.com/alrayyes/a/milestone/3", UpdatedAt: time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC),
		},
		{
			Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 4, Title: "empty", Description: "About empty",
			State: dashboard.MilestoneClosed, ClosedCount: 2,
			URL: "https://github.com/alrayyes/a/milestone/4", UpdatedAt: time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC),
		},
	}, got)
}

func TestListMilestones_NoRepository_IsError(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": nil}})
	}))
	t.Cleanup(srv.Close)

	_, err := github.NewClient("test-token", srv.URL).ListMilestones(t.Context(), "alrayyes", "a")

	require.Error(t, err)
}
