package github_test

import (
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// restSearchServer serves a repository whose one issue sits in a milestone
// with the given title and REST closed count, and records each search query.
type restSearchServer struct {
	*httptest.Server
	mu       sync.Mutex
	queries  []string
	closed   int
	title    string
	repoName string
}

func newRESTSearchServer(t *testing.T, title string, closed int) *restSearchServer {
	t.Helper()
	s := &restSearchServer{closed: closed, title: title, repoName: "a"}
	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"full_name": "alrayyes/" + s.repoName, "name": s.repoName, "owner": map[string]string{"login": "alrayyes"}}})
	})
	mux.HandleFunc("/repos/alrayyes/"+s.repoName+"/pulls", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/"+s.repoName+"/issues", func(w http.ResponseWriter, _ *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		writeJSON(t, w, []map[string]any{{"number": 1, "title": "x", "milestone": map[string]any{
			"number": 3, "title": s.title, "state": "open", "html_url": milestoneURL, "open_issues": 1, "closed_issues": s.closed,
		}}})
	})
	mux.HandleFunc("/search/issues", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		s.queries = append(s.queries, r.URL.Query().Get("q"))
		s.mu.Unlock()
		writeJSON(t, w, map[string]any{"total_count": 5, "items": []map[string]any{}})
	})
	s.Server = httptest.NewServer(mux)
	t.Cleanup(s.Close)

	return s
}

func (s *restSearchServer) searches() []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]string(nil), s.queries...)
}

func TestFetch_RESTFallback_TheClosedIssueSearchIsKeptWhileTheRawCountHolds(t *testing.T) {
	t.Parallel()

	srv := newRESTSearchServer(t, "v2.0", 11)
	client := github.NewClient("", "alrayyes", srv.URL)

	client.Fetch(t.Context())
	client.Fetch(t.Context())

	assert.Len(t, srv.searches(), 1)
}

func TestFetch_RESTFallback_TheClosedIssueSearchRepeatsWhenTheRawCountMoves(t *testing.T) {
	t.Parallel()

	srv := newRESTSearchServer(t, "v2.0", 11)
	client := github.NewClient("", "alrayyes", srv.URL)

	client.Fetch(t.Context())
	srv.mu.Lock()
	srv.closed = 12
	srv.mu.Unlock()
	client.Fetch(t.Context())

	assert.Len(t, srv.searches(), 2)
}

func TestFetch_RESTFallback_ABackslashAndAQuoteInATitleAreEscapedInTheSearch(t *testing.T) {
	t.Parallel()

	srv := newRESTSearchServer(t, `a\"b`, 11)

	github.NewClient("", "alrayyes", srv.URL).Fetch(t.Context())

	require.Len(t, srv.searches(), 1)
	assert.Equal(t, `repo:alrayyes/a milestone:"a\\\"b" is:issue is:closed`, srv.searches()[0])
}

func TestFetch_RESTFallback_ARepositoryNameThatCouldBendTheSearchIsNotSearched(t *testing.T) {
	t.Parallel()

	odd := newRESTSearchServerFor(t, "a milestone:x")

	github.NewClient("", "alrayyes", odd.URL).Fetch(t.Context())

	assert.Empty(t, odd.searches())
}

func newRESTSearchServerFor(t *testing.T, repoName string) *restSearchServer {
	t.Helper()
	s := &restSearchServer{closed: 11, title: "v2.0", repoName: repoName}
	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"full_name": "alrayyes/" + repoName, "name": repoName, "owner": map[string]string{"login": "alrayyes"}}})
	})
	mux.HandleFunc("/repos/alrayyes/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path[len(r.URL.Path)-6:] == "/pulls" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{{"number": 1, "title": "x", "milestone": map[string]any{
			"number": 3, "title": "v2.0", "state": "open", "html_url": milestoneURL, "open_issues": 1, "closed_issues": 11,
		}}})
	})
	mux.HandleFunc("/search/issues", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		s.queries = append(s.queries, r.URL.Query().Get("q"))
		s.mu.Unlock()
		writeJSON(t, w, map[string]any{"total_count": 5, "items": []map[string]any{}})
	})
	s.Server = httptest.NewServer(mux)
	t.Cleanup(s.Close)

	return s
}
