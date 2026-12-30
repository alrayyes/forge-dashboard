package github_test

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// longListServer serves one repository whose open issues fill more than the
// batched page, so they are read on their own.
type longListServer struct {
	url     string
	total   atomic.Int32
	failing atomic.Bool
}

func newLongListServer(t *testing.T) *longListServer {
	t.Helper()

	s := &longListServer{}
	s.total.Store(2)
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		total := int(s.total.Load())
		if _, single := readGraphQLRequest(t, r).Variables["owner"]; !single {
			writeJSON(t, w, reposPage(repoNodeWithIssues("a", total, []map[string]any{issueNode(1, "one")})))

			return
		}
		if s.failing.Load() {
			w.WriteHeader(http.StatusInternalServerError)

			return
		}
		nodes := []map[string]any{}
		for n := 1; n <= total; n++ {
			nodes = append(nodes, issueNode(n, "one"))
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"pullRequests": map[string]any{"nodes": []map[string]any{}},
			"issues":       map[string]any{"nodes": nodes},
		}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	s.url = srv.URL

	return s
}

// With no rows to show, a failed read is not an empty list (#9222).
func TestFetch_AFailedReadOfALongListWithNoRowsHeldIsReported(t *testing.T) {
	t.Parallel()

	s := newLongListServer(t)
	s.failing.Store(true)

	result := github.NewClient("test-token", s.url).Fetch(t.Context())

	assert.Empty(t, result.Issues)
	assert.Equal(t, []dashboard.FailedRepo{{FullName: "alrayyes/a", Issues: true}}, result.FailedRepos)
}

// A changed count means the held rows can't be checked: they stay, the
// repository is marked stale, and the next good read clears it (#9222).
func TestRefresh_AFailedReadOfAChangedLongListKeepsItsRowsAndWarns(t *testing.T) {
	t.Parallel()

	s := newLongListServer(t)
	agg := dashboard.NewAggregator([]dashboard.Source{github.NewClient("test-token", s.url)})
	agg.Refresh(t.Context())
	require.Len(t, agg.Get().Issues, 2)

	s.total.Store(3)
	s.failing.Store(true)
	// Twice: the rows stay however long the read keeps failing.
	for range 2 {
		agg.Refresh(t.Context())

		snap := agg.Get()
		assert.Len(t, snap.Issues, 2)
		require.Len(t, snap.Repos, 1)
		assert.NotNil(t, snap.Repos[0].StaleSince)
	}

	s.failing.Store(false)
	agg.Refresh(t.Context())

	snap := agg.Get()
	assert.Len(t, snap.Issues, 3)
	require.Len(t, snap.Repos, 1)
	assert.Nil(t, snap.Repos[0].StaleSince)
}
