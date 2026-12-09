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

	statusOnly map[int]bool // a commit status and no check run
	noRollup   map[int]bool // the history says no rollup whatever it has
	held       bool         // the newest commit's runs wait for approval
	shifted    bool         // a commit landed between the commits and history reads
	anonymous  bool         // a client with no token
}

func (s *historyStub) hasRollup(i int) bool {
	return (s.checked[i] || s.statusOnly[i]) && !s.noRollup[i]
}

func (s *historyStub) graphqlRequests() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for _, r := range s.requests {
		if r == "POST /graphql" {
			n++
		}
	}

	return n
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

// history answers the one-request read of which commits have a rollup.
func (s *historyStub) history(t *testing.T, w http.ResponseWriter, r *http.Request) {
	t.Helper()
	s.count(r)
	if !s.graphql {
		http.NotFound(w, r)

		return
	}
	nodes := []map[string]any{}
	if s.shifted {
		nodes = append(nodes, map[string]any{"oid": commitSHA(99), "statusCheckRollup": nil})
	}
	for i := range 10 {
		if s.shifted && i == 9 {
			break
		}
		node := map[string]any{"oid": commitSHA(i), "statusCheckRollup": nil}
		if s.hasRollup(i) {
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
			statuses := []map[string]any{}
			if s.statusOnly[i] {
				statuses = append(statuses, map[string]any{"context": "ci/legacy", "state": "success", "target_url": "https://ci.example/1"})
			}
			writeJSON(t, w, map[string]any{"state": "success", "statuses": statuses})
		})
	}
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, r *http.Request) {
		s.count(r)
		runs := []map[string]any{}
		if s.held {
			runs = append(runs, map[string]any{
				"id": 7, "name": "CI", "status": "completed", "conclusion": "action_required",
				"workflow_id": 3, "html_url": "https://github.com/alrayyes/a/actions/runs/7",
			})
		}
		writeJSON(t, w, map[string]any{"total_count": len(runs), "workflow_runs": runs})
	})
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) { s.history(t, w, r) })
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	if s.anonymous {
		return github.NewClient("", "", srv.URL)
	}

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
	assert.Equal(t, 3, stub.total())
}

func TestListDefaultBranchChecks_OnlyTenthCommitHasChecks_MakesSevenRequests(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{9: true}, graphql: true}

	_, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Equal(t, 7, stub.total())
}

func TestListDefaultBranchChecks_OnlyTenthCommitHasChecks_MakesOneGraphQLRequest(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{9: true}, graphql: true}

	_, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Equal(t, 1, stub.graphqlRequests())
}

func TestListDefaultBranchChecks_NoCommitHasChecks_MakesFiveRequests(t *testing.T) {
	t.Parallel()
	stub := &historyStub{graphql: true}

	_, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Equal(t, 5, stub.total())
}

func TestListDefaultBranchChecks_NoCommitHasChecks_HistoryReadReturnsNone(t *testing.T) {
	t.Parallel()
	stub := &historyStub{graphql: true}

	checks, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Empty(t, checks)
}

func TestListDefaultBranchChecks_HistoryReadFails_AsksEveryCommitInTurn(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{9: true}}

	_, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Equal(t, 23, stub.total())
}

func TestListDefaultBranchChecks_HistoryReadFails_StillListsTheChecks(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{9: true}}

	checks, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Equal(t, "https://github.com/alrayyes/a/runs/109", checks[0].URL)
}

func TestListDefaultBranchChecks_NewestCommitHeld_ReadsNoHistory(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{9: true}, graphql: true, held: true}

	_, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Equal(t, 0, stub.graphqlRequests())
}

func TestListDefaultBranchChecks_NewestCommitHeld_ListsTheHeldWorkflow(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{9: true}, graphql: true, held: true}

	checks, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Equal(t, dashboard.CheckAwaitingApproval, checks[0].State)
}

func TestListDefaultBranchChecks_NoToken_SendsNoGraphQLRequest(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{9: true}, graphql: true, anonymous: true}

	_, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Equal(t, 0, stub.graphqlRequests())
}

// A commit landed between the commits read and the history read, so the
// history is shifted by one and no longer lists the tenth commit. An unlisted
// commit is unknown, not unchecked.
func TestListDefaultBranchChecks_HistoryShiftedByANewCommit_StillReadsTheUnlistedOne(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{9: true}, graphql: true, shifted: true}

	checks, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Equal(t, "https://github.com/alrayyes/a/runs/109", checks[0].URL)
}

func TestListDefaultBranchChecks_OnlyAStatusOnTheTenthCommit_ListsIt(t *testing.T) {
	t.Parallel()
	stub := &historyStub{statusOnly: map[int]bool{9: true}, graphql: true}

	checks, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Equal(t, "ci/legacy", checks[0].Name)
}

// The history read is trusted: a commit it says has no rollup is not asked,
// the same fact the Main branches row walks back by.
func TestListDefaultBranchChecks_CheckRunsButNoRollup_IsLeftOut(t *testing.T) {
	t.Parallel()
	stub := &historyStub{checked: map[int]bool{5: true}, noRollup: map[int]bool{5: true}, graphql: true}

	checks, err := listHistoryStub(t, stub)

	require.NoError(t, err)
	assert.Empty(t, checks)
}

// The history read must not change which commit answers: the same list as the
// walk that asks every commit in turn, which is what a forge that can't answer
// the history read falls back to.
func TestListDefaultBranchChecks_HistoryReadAnswersAsTheWalkDoes(t *testing.T) {
	t.Parallel()
	cases := map[string]map[int]bool{
		"checks on the seventh and tenth": {6: true, 9: true},
		"checks on the tenth only":        {9: true},
		"no commit has checks":            {},
	}
	for name, checked := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			walked, err := listHistoryStub(t, &historyStub{checked: checked})
			require.NoError(t, err)

			read, err := listHistoryStub(t, &historyStub{checked: checked, graphql: true})

			require.NoError(t, err)
			assert.Equal(t, walked, read)
		})
	}
}

func TestListDefaultBranchChecks_HistoryReadAnswersAsTheWalkDoesForAStatusOnlyCommit(t *testing.T) {
	t.Parallel()
	walked, err := listHistoryStub(t, &historyStub{statusOnly: map[int]bool{4: true}})
	require.NoError(t, err)

	read, err := listHistoryStub(t, &historyStub{statusOnly: map[int]bool{4: true}, graphql: true})

	require.NoError(t, err)
	assert.Equal(t, walked, read)
}
