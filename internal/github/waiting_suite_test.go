package github_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// GitHub's check rollup can leave out the waiting job of a run started by hand,
// while the commit's check suites still call that run waiting. leftOutServer
// plays such a repository: pull request 4's head and the default branch carry
// rollup and a check suite in suiteStatus.
type leftOutServer struct {
	rollup      map[string]any
	suiteStatus string
	// checkedBefore gives the default branch an older commit with a passed check.
	checkedBefore bool

	mu      sync.Mutex
	rest    []string
	queries []string
}

func (s *leftOutServer) fetch(t *testing.T) dashboard.Result {
	t.Helper()
	suites := map[string]any{"nodes": []map[string]any{{
		"id": "CS_1", "status": s.suiteStatus,
		"workflowRun": map[string]any{
			"databaseId": 9, "runAttempt": 1, "runNumber": 1, "event": "workflow_dispatch",
			"workflow": map[string]any{"databaseId": 7, "name": "ci"},
		},
	}}}
	commit := map[string]any{"oid": "abc123", "checkSuites": suites}
	ref := branchRef(s.rollup)
	ref["target"].(map[string]any)["checkSuites"] = suites
	if s.rollup != nil {
		commit["statusCheckRollup"] = s.rollup
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, r *http.Request) {
		s.note(r.URL.Path)
		writeJSON(t, w, map[string]any{"total_count": 1, "workflow_runs": []map[string]any{{
			"id": 9, "name": "ci", "workflow_id": 7, "status": "waiting",
			"html_url": "https://github.com/alrayyes/a/actions/runs/9",
		}}})
	})
	mux.HandleFunc(pendingPath, func(w http.ResponseWriter, r *http.Request) {
		s.note(r.URL.Path)
		writeJSON(t, w, []map[string]any{reviewable(true, "me")})
	})
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		assert.NoError(t, err)
		s.mu.Lock()
		s.queries = append(s.queries, string(body))
		s.mu.Unlock()
		older := map[string]any{"oid": "older1", "statusCheckRollup": passedRollup()}
		if s.checkedBefore && strings.Contains(string(body), "history(") {
			writeJSON(t, w, map[string]any{"data": map[string]any{"m0": map[string]any{"defaultBranchRef": map[string]any{
				"target": map[string]any{"history": map[string]any{"nodes": []map[string]any{older}}},
			}}}})

			return
		}
		if s.checkedBefore && strings.Contains(string(body), "object(oid") {
			writeJSON(t, w, map[string]any{"data": map[string]any{"c0": map[string]any{"object": older}}})

			return
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{
			"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
			"viewer": map[string]any{"repositories": map[string]any{
				"pageInfo": map[string]any{"hasNextPage": false},
				"nodes": []map[string]any{{
					"name": "a", "url": "https://github.com/alrayyes/a", "viewerPermission": "WRITE",
					"owner": map[string]any{"login": "alrayyes"},
					"pullRequests": map[string]any{"nodes": []map[string]any{{
						"number": 4, "headRefOid": "abc123", "mergeStateStatus": "CLEAN",
						"commits": map[string]any{"nodes": []map[string]any{{"commit": commit}}},
					}}},
					"issues":           map[string]any{"nodes": []map[string]any{}},
					"defaultBranchRef": ref,
				}},
			}},
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", srv.URL).Fetch(t.Context())
	require.Len(t, result.PullRequests, 1)
	require.Len(t, result.MainBranches, 1)

	return result
}

func (s *leftOutServer) note(path string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.rest = append(s.rest, path)
}

// passedRollup lists the finished job of the run whose other job waits.
func passedRollup() map[string]any {
	return rollupOf("SUCCESS", map[string]int{"SUCCESS": 1}, jobOfWaitingRun("SUCCESS"))
}

func jobOfWaitingRun(conclusion string) map[string]any {
	job := checkRun("build", conclusion, "2026-10-10T09:00:00Z", "2026-10-10T09:01:00Z")
	job["checkSuite"] = map[string]any{"status": "WAITING", "workflowRun": map[string]any{
		"databaseId": 9, "runAttempt": 1, "runNumber": 1,
		"workflow": map[string]any{"databaseId": 7, "name": "ci"},
	}}

	return job
}

func TestFetch_AFailedBranchWithAWaitingSuite_StaysFailed(t *testing.T) {
	t.Parallel()
	s := &leftOutServer{
		rollup:      rollupOf("FAILURE", map[string]int{"FAILURE": 1}, jobOfWaitingRun("FAILURE")),
		suiteStatus: "WAITING",
	}

	row := s.fetch(t).MainBranches[0]

	assert.Equal(t, dashboard.MainBranchFailed, row.Status)
	assert.False(t, row.AwaitingReview)
	assert.NotNil(t, row.FinishedAt)
}

// A newest commit whose only run waits is not one nothing checked: the row
// stays on it instead of walking back to an older, passed commit.
func TestFetch_AWaitingSuiteOnTheNewestCommit_KeepsTheRowOnIt(t *testing.T) {
	t.Parallel()
	s := &leftOutServer{suiteStatus: "WAITING", checkedBefore: true}

	row := s.fetch(t).MainBranches[0]

	assert.Equal(t, dashboard.MainBranchAwaitingApproval, row.Status)
	require.NotNil(t, row.Commit)
	assert.Equal(t, "0123456", row.Commit.SHA)
}

func TestFetch_AWaitingSuiteTheRollupLeavesOut_MarksTheRows(t *testing.T) {
	t.Parallel()
	s := &leftOutServer{rollup: passedRollup(), suiteStatus: "WAITING"}

	result := s.fetch(t)

	pr := result.PullRequests[0]
	assert.True(t, pr.AwaitingWorkflowApproval)
	assert.Equal(t, dashboard.ApprovalWaitWaiting, pr.RunAwaitingApproval)
	row := result.MainBranches[0]
	assert.Equal(t, dashboard.MainBranchAwaitingApproval, row.Status)
	assert.Equal(t, "https://github.com/alrayyes/a/actions/runs/9", row.RunURL)
	assert.True(t, row.AwaitingReview)
	assert.Nil(t, row.FinishedAt)
	assert.Zero(t, row.DurationSeconds)
	require.NotEmpty(t, s.queries)
	_, pulls, found := strings.Cut(s.queries[0], "pullRequests(")
	require.True(t, found)
	assert.Contains(t, pulls, "checkSuites(last: 10)", "the pull request's head asks for its suites")
}

// With the waiting job as the commit's only check there is no rollup at all.
func TestFetch_AWaitingSuiteOnACommitWithNoRollup_MarksTheBranch(t *testing.T) {
	t.Parallel()
	s := &leftOutServer{suiteStatus: "WAITING"}

	row := s.fetch(t).MainBranches[0]

	assert.Equal(t, dashboard.MainBranchAwaitingApproval, row.Status)
	assert.True(t, row.AwaitingReview)
}

func TestFetch_NoWaitingSuite_AsksGitHubNothingMore(t *testing.T) {
	t.Parallel()
	s := &leftOutServer{rollup: passedRollup(), suiteStatus: "COMPLETED"}

	result := s.fetch(t)

	assert.False(t, result.PullRequests[0].AwaitingWorkflowApproval)
	assert.Equal(t, dashboard.MainBranchPassed, result.MainBranches[0].Status)
	assert.Empty(t, s.rest)
}
