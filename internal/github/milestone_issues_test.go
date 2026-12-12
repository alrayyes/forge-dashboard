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

func milestoneIssuesServer(t *testing.T, milestone any, queries *[]graphqlRequestBody) *httptest.Server {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if queries != nil {
			*queries = append(*queries, body)
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{"milestone": milestone}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func milestoneIssueNode(number int, state string, closedBy any) map[string]any {
	return map[string]any{
		"number": number, "title": "Issue", "url": "https://github.com/alrayyes/a/issues/1", "state": state,
		"author":    map[string]any{"login": "demo-a", "avatarUrl": "https://avatars.example.com/u/1"},
		"labels":    map[string]any{"nodes": []map[string]any{{"name": "bug", "color": "d73a4a"}}},
		"createdAt": "2026-10-01T10:00:00Z", "updatedAt": "2026-10-02T10:00:00Z",
		"closedAt":                       map[bool]any{true: "2026-10-03T10:00:00Z", false: nil}[state == "CLOSED"],
		"closedByPullRequestsReferences": map[string]any{"nodes": closedBy},
	}
}

func sampleMilestoneNode(nodes []map[string]any, hasNext bool) map[string]any {
	return map[string]any{
		"number": 3, "title": "v1", "state": "OPEN", "dueOn": "2026-12-31T00:00:00Z",
		"description": "The first release.", "createdAt": "2026-09-01T08:00:00Z", "closedAt": nil,
		"url":    "https://github.com/alrayyes/a/milestone/3",
		"open":   map[string]any{"totalCount": 4},
		"closed": map[string]any{"totalCount": 7},
		"issues": map[string]any{
			"pageInfo": map[string]any{"hasNextPage": hasNext, "endCursor": "Y3Vyc29y"},
			"nodes":    nodes,
		},
	}
}

func TestGetMilestoneIssues_ReadsOpenAndClosedIssuesInOneRequest(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	closedBy := []map[string]any{{"number": 9, "merged": true, "url": "https://github.com/alrayyes/a/pull/9", "repository": map[string]any{"nameWithOwner": "alrayyes/a"}}}
	srv := milestoneIssuesServer(t, sampleMilestoneNode([]map[string]any{
		milestoneIssueNode(1, "OPEN", []map[string]any{}),
		milestoneIssueNode(2, "CLOSED", closedBy),
	}, false), &queries)

	got, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	require.Len(t, queries, 1, "one request per read")
	assert.InDelta(t, 30, queries[0].Variables["first"], 0.001)
	assert.Equal(t, "alrayyes/a", got.Repo)
	assert.Equal(t, "v1", got.Milestone.Title)
	require.NotNil(t, got.Milestone.DueOn)
	assert.Equal(t, "2026-12-31", *got.Milestone.DueOn)
	assert.Equal(t, 4, got.OpenCount, "issues only")
	assert.Equal(t, 7, got.ClosedCount, "issues only")
	require.Len(t, got.Items, 2)
	assert.Equal(t, dashboard.IssueStateOpen, got.Items[0].State)
	assert.Nil(t, got.Items[0].ClosedAt)
	assert.Nil(t, got.Items[0].ClosedBy)
	assert.Equal(t, dashboard.IssueStateClosed, got.Items[1].State)
	require.NotNil(t, got.Items[1].ClosedAt)
	require.NotNil(t, got.Items[1].ClosedBy)
	assert.Equal(t, dashboard.ClosedBy{Repo: "alrayyes/a", Number: 9, URL: "https://github.com/alrayyes/a/pull/9"}, *got.Items[1].ClosedBy)
	assert.Equal(t, "demo-a", got.Items[0].Author)
	require.NotNil(t, got.Items[0].Milestone, "the row draws its milestone")
	assert.Equal(t, 4, got.Items[0].Milestone.OpenCount)
	assert.Nil(t, got.NextCursor)
	assert.Nil(t, got.MoreURL, "nothing is cut off")
}

func TestGetMilestoneIssues_ACutOffListGivesTheCursorAndTheForgePage(t *testing.T) {
	t.Parallel()

	var queries []graphqlRequestBody
	srv := milestoneIssuesServer(t, sampleMilestoneNode([]map[string]any{milestoneIssueNode(1, "OPEN", []map[string]any{})}, true), &queries)

	got, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "YWJj", 1)

	require.NoError(t, err)
	assert.Equal(t, "YWJj", queries[0].Variables["after"])
	require.NotNil(t, got.NextCursor)
	assert.Equal(t, "Y3Vyc29y", *got.NextCursor)
	require.NotNil(t, got.MoreURL)
	assert.Equal(t, "https://github.com/alrayyes/a/milestone/3", *got.MoreURL)
}

func TestGetMilestoneIssues_AMissingMilestoneIsNotFound(t *testing.T) {
	t.Parallel()

	srv := milestoneIssuesServer(t, nil, nil)

	_, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 99, dashboard.MilestoneIssuesAll, "", 30)

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
}

func TestGetMilestoneIssues_AsksTheForgeForJustTheStateWanted(t *testing.T) {
	t.Parallel()

	for state, want := range map[dashboard.MilestoneIssueState][]any{
		dashboard.MilestoneIssuesOpen:   {"OPEN"},
		dashboard.MilestoneIssuesClosed: {"CLOSED"},
		dashboard.MilestoneIssuesAll:    {"OPEN", "CLOSED"},
	} {
		t.Run(string(state), func(t *testing.T) {
			t.Parallel()
			var queries []graphqlRequestBody
			srv := milestoneIssuesServer(t, sampleMilestoneNode(nil, false), &queries)

			_, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, state, "", 30)

			require.NoError(t, err)
			assert.Equal(t, want, queries[0].Variables["states"])
		})
	}
}

func TestGetMilestoneIssues_AMergedClosingPullRequestIsPreferred(t *testing.T) {
	t.Parallel()

	closedBy := []map[string]any{
		{"number": 8, "url": "u8", "merged": false, "repository": map[string]any{"nameWithOwner": "alrayyes/a"}},
		{"number": 9, "url": "u9", "merged": true, "repository": map[string]any{"nameWithOwner": "alrayyes/b"}},
	}
	srv := milestoneIssuesServer(t, sampleMilestoneNode([]map[string]any{milestoneIssueNode(2, "CLOSED", closedBy)}, false), nil)

	got, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesClosed, "", 30)

	require.NoError(t, err)
	assert.Equal(t, &dashboard.ClosedBy{Repo: "alrayyes/b", Number: 9, URL: "u9"}, got.Items[0].ClosedBy)
}

func TestGetMilestoneIssues_AnIssueClosedByHandHasNoCloser(t *testing.T) {
	t.Parallel()

	closedBy := []map[string]any{
		{"number": 8, "url": "u8", "merged": false, "repository": map[string]any{"nameWithOwner": "alrayyes/a"}},
	}
	srv := milestoneIssuesServer(t, sampleMilestoneNode([]map[string]any{milestoneIssueNode(2, "CLOSED", closedBy)}, false), nil)

	got, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesClosed, "", 30)

	require.NoError(t, err)
	assert.Nil(t, got.Items[0].ClosedBy, "a pull request that is not merged did not close it")
}

func TestGetMilestoneIssues_ACursorThatIsNotBase64IsInvalid(t *testing.T) {
	t.Parallel()

	srv := milestoneIssuesServer(t, sampleMilestoneNode(nil, false), nil)

	_, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "not a cursor!", 30)

	require.ErrorIs(t, err, dashboard.ErrInvalidCursor)
}

func TestGetMilestoneIssues_ACursorGitHubDoesNotRecogniseIsInvalid(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": nil,
			"errors": []map[string]any{{
				"type": "INVALID_CURSOR_ARGUMENTS", "message": "`Zm9yZ2Vk` does not appear to be a valid cursor.",
			}},
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	_, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "Zm9yZ2Vk", 30)

	require.ErrorIs(t, err, dashboard.ErrInvalidCursor)
}

func TestGetMilestoneIssues_TheHeaderCarriesTheMilestonesDescription(t *testing.T) {
	t.Parallel()
	srv := milestoneIssuesServer(t, sampleMilestoneNode([]map[string]any{}, false), nil)

	got, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	assert.Equal(t, "The first release.", got.Milestone.Description)
}

func TestGetMilestoneIssues_TheHeaderCarriesWhenTheMilestoneWasCreated(t *testing.T) {
	t.Parallel()
	srv := milestoneIssuesServer(t, sampleMilestoneNode([]map[string]any{}, false), nil)

	got, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	require.NotNil(t, got.Milestone.CreatedAt)
	assert.Equal(t, time.Date(2026, 9, 1, 8, 0, 0, 0, time.UTC), got.Milestone.CreatedAt.UTC())
}

func TestGetMilestoneIssues_TheHeaderCarriesWhenTheMilestoneWasClosed(t *testing.T) {
	t.Parallel()
	node := sampleMilestoneNode([]map[string]any{}, false)
	node["state"], node["closedAt"] = "CLOSED", "2026-11-30T12:00:00Z"
	srv := milestoneIssuesServer(t, node, nil)

	got, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	require.NotNil(t, got.Milestone.ClosedAt)
	assert.Equal(t, time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC), got.Milestone.ClosedAt.UTC())
}

func TestGetMilestoneIssues_AnOpenMilestoneHasNoClosedAt(t *testing.T) {
	t.Parallel()
	srv := milestoneIssuesServer(t, sampleMilestoneNode([]map[string]any{}, false), nil)

	got, err := github.NewClient("test-token", "", srv.URL).GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	assert.Nil(t, got.Milestone.ClosedAt)
}
