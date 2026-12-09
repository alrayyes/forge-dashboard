package github_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// historyStub is a GitHub whose default branch has ten commits, newest first,
// of which only the ones in checked have check runs. It counts every request,
// and answers the history read when graphql is set (#6544).
type historyStub struct {
	mu       sync.Mutex
	requests []string
	checked  map[int]bool
	graphql  bool
}

func commitSHA(i int) string { return fmt.Sprintf("%040d", i+1) }

func (s *historyStub) count(r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.requests = append(s.requests, r.Method+" "+r.URL.Path)
}

func (s *historyStub) total() int {
	s.mu.Lock()
	defer s.mu.Unlock()

	return len(s.requests)
}

func (s *historyStub) serve(t *testing.T) *github.Client {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/commits", func(w http.ResponseWriter, r *http.Request) {
		s.count(r)
		commits := []map[string]any{}
		for i := range 10 {
			commits = append(commits, map[string]any{"sha": commitSHA(i)})
		}
		writeJSON(t, w, commits)
	})
	for i := range 10 {
		sha := commitSHA(i)
		mux.HandleFunc("/repos/alrayyes/a/commits/"+sha+"/check-runs", func(w http.ResponseWriter, r *http.Request) {
			s.count(r)
			runs := []map[string]any{}
			if s.checked[i] {
				runs = append(runs, map[string]any{
					"id": 100 + i, "name": "build", "status": "completed", "conclusion": "success",
					"html_url": fmt.Sprintf("https://github.com/alrayyes/a/runs/%d", 100+i),
				})
			}
			writeJSON(t, w, map[string]any{"total_count": len(runs), "check_runs": runs})
		})
		mux.HandleFunc("/repos/alrayyes/a/commits/"+sha+"/status", func(w http.ResponseWriter, r *http.Request) {
			s.count(r)
			writeJSON(t, w, map[string]any{"statuses": []map[string]any{}})
		})
	}
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, r *http.Request) {
		s.count(r)
		writeJSON(t, w, map[string]any{"total_count": 0, "workflow_runs": []map[string]any{}})
	})
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		s.count(r)
		if !s.graphql {
			http.NotFound(w, r)

			return
		}
		nodes := []map[string]any{}
		for i := range 10 {
			node := map[string]any{"oid": commitSHA(i), "statusCheckRollup": nil}
			if s.checked[i] {
				node["statusCheckRollup"] = map[string]any{"state": "SUCCESS"}
			}
			nodes = append(nodes, node)
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{
			"rateLimit": map[string]any{"cost": 1},
			"m0": map[string]any{"defaultBranchRef": map[string]any{"target": map[string]any{
				"history": map[string]any{"nodes": nodes},
			}}},
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", "", srv.URL)
}

func listHistoryStub(t *testing.T, stub *historyStub) ([]dashboard.Check, error) {
	t.Helper()

	checks, err := stub.serve(t).ListDefaultBranchChecks(t.Context(), "alrayyes", "a")
	if err != nil {
		return nil, fmt.Errorf("list default branch checks: %w", err)
	}

	return checks, nil
}

func TestListDefaultBranchChecks_NewestCommitHasChecks_MakesThreeRequests(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{0: true}, graphql: true}

	_, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.LessOrEqual(t, stub.total(), 3)
}

func TestListDefaultBranchChecks_OnlyTenthCommitHasChecks_MakesAtMostHalfOfTwentyTwoRequests(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{9: true}, graphql: true}

	_, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.LessOrEqual(t, stub.total(), 11)
}

func TestListDefaultBranchChecks_NoCommitHasChecks_ReadsNoCommitOneByOne(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{}, graphql: true}

	_, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.LessOrEqual(t, stub.total(), 11)
}

func TestListDefaultBranchChecks_NoCommitHasChecks_HistoryReadReturnsNone(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{}, graphql: true}

	checks, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Empty(t, checks)
}

// The history read must not change which commit answers: the same list as the
// walk that asks every commit in turn, which is what a forge that can't answer
// the history read falls back to.
func TestListDefaultBranchChecks_HistoryReadAnswersAsTheWalkDoes(t *testing.T) {
	t.Parallel()
	walked, err := listHistoryStub(t, &historyStub{checked: map[int]bool{6: true, 9: true}})
	require.NoError(t, err)

	read, err := listHistoryStub(t, &historyStub{checked: map[int]bool{6: true, 9: true}, graphql: true})

	require.NoError(t, err)
	assert.Equal(t, walked, read)
}
