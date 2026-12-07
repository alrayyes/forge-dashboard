package github_test

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func milestonedIssue(title string) map[string]any {
	n := maps.Clone(issueNode(1, "first"))
	n["milestone"] = map[string]any{"number": 1, "title": title, "state": "OPEN"}

	return n
}

func repoAnswer(issue map[string]any) map[string]any {
	return map[string]any{"data": map[string]any{"repository": map[string]any{
		"pullRequests": map[string]any{"nodes": []map[string]any{}},
		"issues":       map[string]any{"nodes": []map[string]any{issue}},
	}}}
}

// Renaming a milestone doesn't change an issue's updatedAt, so a since-filtered
// poll never reports it. What a read of the one repository found has to be what
// the next poll merges onto.
func TestFetch_AfterFetchRepo_KeepsTheRenamedMilestone(t *testing.T) {
	t.Parallel()

	var polls atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if _, one := readGraphQLRequest(t, r).Variables["owner"]; one {
			writeJSON(t, w, repoAnswer(milestonedIssue("New")))

			return
		}
		nodes := []map[string]any{}
		if polls.Add(1) == 1 {
			nodes = append(nodes, milestonedIssue("Old"))
		}
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 1, nodes)))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	first := client.Fetch(t.Context())
	require.Len(t, first.Issues, 1)
	owner, name, _ := strings.Cut(first.Issues[0].Repo, "/")
	_, _, err := client.FetchRepo(t.Context(), owner, name, first.Issues[0].Repo)
	require.NoError(t, err)

	result := client.Fetch(t.Context())

	require.Len(t, result.Issues, 1)
	require.NotNil(t, result.Issues[0].Milestone)
	assert.Equal(t, "New", result.Issues[0].Milestone.Title)
}

// A poll already under way when the repository is read on its own holds older
// rows, and must not save them over the newer ones.
func TestFetch_FetchRepoDuringAPoll_IsNotOverwrittenByThePoll(t *testing.T) {
	t.Parallel()

	var (
		polls  atomic.Int32
		client *github.Client
		repo   string
	)
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if _, one := readGraphQLRequest(t, r).Variables["owner"]; one {
			writeJSON(t, w, repoAnswer(milestonedIssue("New")))

			return
		}
		nodes := []map[string]any{}
		switch polls.Add(1) {
		case 1:
			nodes = append(nodes, milestonedIssue("Old"))
		case 2:
			owner, name, _ := strings.Cut(repo, "/")
			_, _, err := client.FetchRepo(t.Context(), owner, name, repo)
			assert.NoError(t, err)
			nodes = append(nodes, milestonedIssue("Old"))
		}
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 1, nodes)))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client = github.NewClient("test-token", "", srv.URL)
	first := client.Fetch(t.Context())
	require.Len(t, first.Issues, 1)
	repo = first.Issues[0].Repo
	client.Fetch(t.Context())

	result := client.Fetch(t.Context())

	require.Len(t, result.Issues, 1)
	require.NotNil(t, result.Issues[0].Milestone)
	assert.Equal(t, "New", result.Issues[0].Milestone.Title)
}
