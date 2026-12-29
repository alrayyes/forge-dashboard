package github_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var (
	_ dashboard.ApprovalReader = (*github.Client)(nil)
	_ dashboard.ApprovalReader = (*github.Multi)(nil)
	_ dashboard.ApprovalReader = (*dashboard.GenericSource)(nil)
)

// waitServer plays GitHub for pull request 4, whose head has one job waiting.
// pending is that run's waiting deployments.
type waitServer struct {
	pending       []map[string]any
	pendingStatus int
	pulls         []map[string]any
	// deployments, when set, makes the client an App's with that Deployments
	// level and a linked account.
	deployments string

	mu    sync.Mutex
	calls []string
}

func (s *waitServer) count(call string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for _, c := range s.calls {
		if c == call {
			n++
		}
	}

	return n
}

const pendingPath = "/repos/alrayyes/a/actions/runs/9/pending_deployments"

func (s *waitServer) start(t *testing.T) *github.Client {
	t.Helper()
	handle := func(mux *http.ServeMux, pattern string, body func() any) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			s.mu.Lock()
			s.calls = append(s.calls, r.URL.Path)
			s.mu.Unlock()
			writeJSON(t, w, body())
		})
	}
	mux := http.NewServeMux()
	handle(mux, "GET /repos/alrayyes/a/pulls/4", func() any {
		return map[string]any{"number": 4, "head": map[string]any{
			"sha": "abc123", "ref": "feature", "repo": map[string]any{"owner": map[string]any{"login": "someone"}},
		}}
	})
	handle(mux, "GET /repos/alrayyes/a/pulls", func() any { return s.pulls })
	handle(mux, "GET /repos/alrayyes/a/commits/abc123/check-runs", func() any {
		return map[string]any{"total_count": 1, "check_runs": []map[string]any{{
			"id": 77, "name": "deploy", "status": "waiting",
			"html_url": "https://github.example/alrayyes/a/actions/runs/9/job/77",
		}}}
	})
	handle(mux, "GET /repos/alrayyes/a/actions/runs", func() any {
		return map[string]any{"total_count": 0, "workflow_runs": []any{}}
	})
	handle(mux, "GET /repos/alrayyes/a/commits/abc123/status", func() any {
		return map[string]any{"state": "success", "statuses": []any{}}
	})
	mux.HandleFunc("GET "+pendingPath, func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		s.calls = append(s.calls, r.URL.Path)
		s.mu.Unlock()
		if s.pendingStatus != 0 {
			w.WriteHeader(s.pendingStatus)

			return
		}
		writeJSON(t, w, s.pending)
	})
	if s.deployments != "" {
		mux.HandleFunc(fmt.Sprintf("/app/installations/%d/access_tokens", testInstallationID), func(w http.ResponseWriter, _ *http.Request) {
			writeJSON(t, w, map[string]any{
				"token": "installation-token", "expires_at": time.Now().Add(time.Hour).UTC().Format(time.RFC3339),
				"permissions": map[string]any{"deployments": s.deployments},
			})
		})
	}
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	if s.deployments == "" {
		return github.NewClient("token", srv.URL)
	}
	c, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, srv.URL)
	require.NoError(t, err)
	c.SetCommandBearer(func() (string, error) { return "user-token", nil })

	return c
}

func reviewable(canApprove bool, login string) map[string]any {
	env := environment(1, canApprove)
	env["reviewers"] = []map[string]any{{"type": "User", "reviewer": map[string]any{"login": login}}}

	return env
}

func waitTimerOnly() map[string]any {
	env := environment(2, false)
	env["wait_timer"] = 30
	env["reviewers"] = []any{}

	return env
}

func onlyCheck(t *testing.T, client *github.Client) dashboard.Check {
	t.Helper()
	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 4)
	require.NoError(t, err)
	require.Len(t, checks, 1)

	return checks[0]
}

func TestListChecks_AJobWaitingOnAReviewer_AwaitsApproval(t *testing.T) {
	t.Parallel()
	s := &waitServer{pending: []map[string]any{reviewable(true, "me")}}

	check := onlyCheck(t, s.start(t))

	assert.Equal(t, dashboard.CheckAwaitingApproval, check.State)
	assert.True(t, check.Approvable)
	assert.Equal(t, int64(9), check.RunID)
	assert.Equal(t, int64(77), check.JobID)
	assert.Equal(t, "abc123", check.HeadSHA)
	assert.Equal(t, "someone", check.HeadOwner)
}

func TestListChecks_AReviewThatIsSomeoneElses_AwaitsWithoutAButton(t *testing.T) {
	t.Parallel()
	s := &waitServer{pending: []map[string]any{reviewable(false, "them")}}

	check := onlyCheck(t, s.start(t))

	assert.Equal(t, dashboard.CheckAwaitingApproval, check.State)
	assert.False(t, check.Approvable)
	assert.Empty(t, check.HeadSHA)
}

func TestListChecks_AWaitTimer_StaysQueued(t *testing.T) {
	t.Parallel()
	s := &waitServer{pending: []map[string]any{waitTimerOnly()}}

	assert.Equal(t, dashboard.CheckQueued, onlyCheck(t, s.start(t)).State)
}

func TestListChecks_UnreadableDeployments_StayQueued(t *testing.T) {
	t.Parallel()
	s := &waitServer{pendingStatus: http.StatusNotFound}

	assert.Equal(t, dashboard.CheckQueued, onlyCheck(t, s.start(t)).State)
}

func TestListChecks_WaitingDeploymentsAreAskedOnceAMinute(t *testing.T) {
	t.Parallel()
	s := &waitServer{pending: []map[string]any{reviewable(true, "me")}}
	client := s.start(t)

	onlyCheck(t, client)
	onlyCheck(t, client)

	assert.Equal(t, 1, s.count(pendingPath))
}

// An unreadable runs list is remembered like any answer, so the lists don't
// ask for it again on every read.
func TestFetch_AnUnreadableRunsList_IsAskedOnce(t *testing.T) {
	t.Parallel()
	var mu sync.Mutex
	asked := map[string]int{}
	client := waitingGraphQL(t, func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		asked[r.URL.Query().Get("head_sha")]++
		w.WriteHeader(http.StatusForbidden)
	}, nil)

	client.Fetch(t.Context())
	client.Fetch(t.Context())

	mu.Lock()
	defer mu.Unlock()
	require.NotEmpty(t, asked)
	for sha, times := range asked {
		assert.Equal(t, 1, times, sha)
	}
}

// fetchWaiting is one Fetch of a repository whose pull request 4 and default
// branch each have a job waiting, in run 9.
func fetchWaiting(t *testing.T, pending []map[string]any) dashboard.Result {
	t.Helper()
	result := waitingGraphQL(t, func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 1, "workflow_runs": []map[string]any{{
			"id": 9, "name": "ci", "workflow_id": 7, "status": "waiting",
			"html_url": "https://github.com/alrayyes/a/actions/runs/9",
		}}})
	}, pending).Fetch(t.Context())
	require.Len(t, result.PullRequests, 1)
	require.Len(t, result.MainBranches, 1)

	return result
}

// waitingGraphQL plays GitHub's lists for that repository. runs answers for the
// head commit's workflow runs.
func waitingGraphQL(t *testing.T, runs http.HandlerFunc, pending []map[string]any) *github.Client {
	t.Helper()
	rollup := map[string]any{"state": "PENDING", "contexts": map[string]any{
		"checkRunCountsByState": []map[string]any{{"state": "WAITING", "count": 1}},
		"nodes": []map[string]any{{
			"__typename": "CheckRun", "name": "deploy", "status": "WAITING",
			"detailsUrl": "https://github.com/alrayyes/a/actions/runs/9/job/77",
		}},
	}}
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", runs)
	mux.HandleFunc(pendingPath, func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, pending) })
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"data": map[string]any{
			"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
			"viewer": map[string]any{"repositories": map[string]any{
				"pageInfo": map[string]any{"hasNextPage": false},
				"nodes": []map[string]any{{
					"name": "a", "url": "https://github.com/alrayyes/a", "viewerPermission": "WRITE",
					"owner": map[string]any{"login": "alrayyes"},
					"pullRequests": map[string]any{"nodes": []map[string]any{{
						"number": 4, "headRefOid": "abc123", "mergeStateStatus": "BLOCKED",
						"commits": map[string]any{"nodes": []map[string]any{{
							"commit": map[string]any{"oid": "abc123", "statusCheckRollup": rollup},
						}}},
					}}},
					"issues":           map[string]any{"nodes": []map[string]any{}},
					"defaultBranchRef": branchRef(rollup),
				}},
			}},
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", srv.URL)
}

func TestFetch_ADeploymentWaitingForReview_MarksTheRows(t *testing.T) {
	t.Parallel()

	result := fetchWaiting(t, []map[string]any{reviewable(true, "me")})

	pr := result.PullRequests[0]
	assert.True(t, pr.AwaitingWorkflowApproval)
	assert.Equal(t, dashboard.ApprovalWaitWaiting, pr.RunAwaitingApproval)
	assert.Equal(t, dashboard.CIFailure, pr.CI)
	assert.True(t, pr.FailingOnlyForApproval)
	assert.True(t, pr.DeploymentWaitOnly)
	row := result.MainBranches[0]
	assert.Equal(t, dashboard.MainBranchAwaitingApproval, row.Status)
	assert.Equal(t, "https://github.com/alrayyes/a/actions/runs/9", row.RunURL)
	assert.True(t, row.AwaitingReview)
}

func TestFetch_AWaitTimer_LeavesTheRowsRunning(t *testing.T) {
	t.Parallel()

	result := fetchWaiting(t, []map[string]any{waitTimerOnly()})

	assert.False(t, result.PullRequests[0].AwaitingWorkflowApproval)
	assert.Equal(t, dashboard.CIPending, result.PullRequests[0].CI)
	assert.Equal(t, dashboard.MainBranchRunning, result.MainBranches[0].Status)
}

func TestReviewWait_LeavesOutWaitTimers_AndAlwaysAsksAgain(t *testing.T) {
	t.Parallel()
	s := &waitServer{pending: []map[string]any{waitTimerOnly(), reviewable(false, "them")}}
	client := s.start(t)

	for range 2 {
		wait, err := client.ReviewWait(t.Context(), "alrayyes", "a", 9)
		require.NoError(t, err)
		assert.Equal(t, dashboard.ReviewWait{Environments: []dashboard.ReviewEnvironment{{ID: 1, Name: "production", Blocked: dashboard.ApproveNotReviewer}}}, wait)
	}
	assert.Equal(t, 2, s.count(pendingPath))
}

func TestPullRequestForHead_IsTheOneAtThatCommit(t *testing.T) {
	t.Parallel()
	s := &waitServer{pulls: []map[string]any{
		{"number": 3, "head": map[string]any{"sha": "older"}},
		{"number": 4, "head": map[string]any{"sha": "abc123"}},
	}}

	number, err := s.start(t).PullRequestForHead(t.Context(), "alrayyes", "a", "someone", "feature", "abc123")

	require.NoError(t, err)
	assert.Equal(t, 4, number)
}

func TestRunHead_NamesTheRunsRepositoryAndBranch(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /repos/alrayyes/a/actions/runs/9", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"id": 9, "head_branch": "feature", "head_repository": map[string]any{"owner": map[string]any{"login": "someone"}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	owner, branch, err := github.NewClient("token", srv.URL).RunHead(t.Context(), "alrayyes", "a", 9)

	require.NoError(t, err)
	assert.Equal(t, "someone", owner)
	assert.Equal(t, "feature", branch)
}
