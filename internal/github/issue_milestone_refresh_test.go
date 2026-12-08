package github_test

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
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

// heldRead is a read of one repository that has reached the forge and waits
// there until finish.
type heldRead struct {
	reached, release, done chan struct{}
}

func newHeldRead() *heldRead {
	return &heldRead{reached: make(chan struct{}), release: make(chan struct{}), done: make(chan struct{})}
}

// answer is called by the fake forge before it answers the read.
func (h *heldRead) answer() {
	close(h.reached)
	<-h.release
}

func (h *heldRead) start(t *testing.T, client *github.Client) {
	t.Helper()
	go func() {
		defer close(h.done)
		_, _, err := client.FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")
		assert.NoError(t, err)
	}()
	<-h.reached
}

func (h *heldRead) finish() {
	close(h.release)
	<-h.done
}

// A poll that starts and ends while the repository is being read on its own
// merged onto the old rows. The read still has what a poll can't report.
func TestFetch_APollWithinAFetchRepo_DoesNotDiscardTheRead(t *testing.T) {
	t.Parallel()

	var polls atomic.Int32
	held := newHeldRead()
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if _, one := readGraphQLRequest(t, r).Variables["owner"]; one {
			held.answer()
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
	client.Fetch(t.Context())
	held.start(t, client)
	client.Fetch(t.Context())
	held.finish()

	result := client.Fetch(t.Context())

	require.Len(t, result.Issues, 1)
	require.NotNil(t, result.Issues[0].Milestone)
	assert.Equal(t, "New", result.Issues[0].Milestone.Title)
}

// A poll that has already taken the old rows when the read ends must not save
// them over it, though it started after the read did. The poll's second request,
// for the pull requests past its first page, comes between the two.
func TestFetch_FetchRepoEndingBetweenAPollsMergeAndSave_IsNotOverwritten(t *testing.T) {
	t.Parallel()

	var polls atomic.Int32
	held := newHeldRead()
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if _, one := body.Variables["owner"]; one {
			// A read of the whole repository asks for its issues; the page
			// of pull requests doesn't.
			if strings.Contains(body.Query, "issues(") {
				held.answer()
				writeJSON(t, w, repoAnswer(milestonedIssue("New")))

				return
			}
			held.finish()
			writeJSON(t, w, repoAnswer(milestonedIssue("New")))

			return
		}
		nodes := []map[string]any{}
		poll := polls.Add(1)
		if poll == 1 {
			nodes = append(nodes, milestonedIssue("Old"))
		}
		repo := repoNodeWithIssues("a", 1, nodes)
		if poll == 2 {
			repo["pullRequestsTotal"] = map[string]any{"totalCount": 1}
		}
		writeJSON(t, w, reposPage(repo))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.Fetch(t.Context())
	held.start(t, client)
	client.Fetch(t.Context())

	result := client.Fetch(t.Context())

	require.Len(t, result.Issues, 1)
	require.NotNil(t, result.Issues[0].Milestone)
	assert.Equal(t, "New", result.Issues[0].Milestone.Title)
}

// The first poll has no earlier rows, but its own can still be the older ones.
func TestFetch_FetchRepoDuringTheFirstPoll_IsNotOverwritten(t *testing.T) {
	t.Parallel()

	var (
		polls  atomic.Int32
		client *github.Client
	)
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		if _, one := readGraphQLRequest(t, r).Variables["owner"]; one {
			writeJSON(t, w, repoAnswer(milestonedIssue("New")))

			return
		}
		nodes := []map[string]any{}
		if polls.Add(1) == 1 {
			_, _, err := client.FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")
			assert.NoError(t, err)
			nodes = append(nodes, milestonedIssue("Old"))
		}
		writeJSON(t, w, reposPage(repoNodeWithIssues("a", 1, nodes)))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client = github.NewClient("test-token", "", srv.URL)
	client.Fetch(t.Context())

	result := client.Fetch(t.Context())

	require.Len(t, result.Issues, 1)
	require.NotNil(t, result.Issues[0].Milestone)
	assert.Equal(t, "New", result.Issues[0].Milestone.Title)
}

// The board drops a read that a later poll overtook, so the next poll has to
// fetch that repository even though nothing the probe sees has moved.
func TestFetch_Incremental_AfterAPollOvertookAFetchRepo_FetchesTheRepoAgain(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	held := newHeldRead()
	s.onSingle = held.answer
	client := s.client()
	client.Fetch(t.Context())
	held.start(t, client)
	client.Fetch(t.Context())
	held.finish()

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Equal(t, []string{"alrayyes/b"}, result.Unchanged)
}

// A poll that began during the read and was still running when it ended puts
// its own rows on the board, so it too leaves the repository to be fetched.
func TestFetch_Incremental_AfterAFetchRepoEndedDuringAPoll_FetchesTheRepoAgain(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	held := newHeldRead()
	s.onSingle = held.answer
	client := s.client()
	client.Fetch(t.Context())
	held.start(t, client)
	s.onListing = held.finish
	client.Fetch(t.Context())

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Equal(t, []string{"alrayyes/b"}, result.Unchanged)
}

// A poll that skipped the repository leaves its time where it was, and still
// overtakes the read on the board.
func TestFetch_Incremental_AfterAPollThatSkippedTheRepoOvertookAFetchRepo_FetchesTheRepoAgain(t *testing.T) {
	t.Parallel()

	s := newIncrementalServer(t, "a", "b")
	held := newHeldRead()
	s.onSingle = held.answer
	client := s.client()
	client.Fetch(t.Context())
	held.start(t, client)
	skipping := client.Fetch(dashboard.WithIncremental(t.Context()))
	require.Contains(t, skipping.Unchanged, "alrayyes/a")
	held.finish()

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Equal(t, []string{"alrayyes/b"}, result.Unchanged)
}
