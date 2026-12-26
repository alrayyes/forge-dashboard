package github_test

import (
	"cmp"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.RunApprover = (*github.Client)(nil)

// approveServer plays GitHub for run 9. approveStatus is what the route that
// approves a held run answers, 0 for 201. pending is the run's waiting
// deployments.
type approveServer struct {
	approveStatus int
	pending       []map[string]any
	pendingStatus int
	reviewStatus  int

	// prHead, prBranch and prRepo are pull request 4's head, the run's own when
	// empty.
	prHead   string
	prBranch string
	prRepo   string
	// refusalHeaders go out with every refusal of the linked user's token.
	refusalHeaders map[string]string

	mu       sync.Mutex
	calls    []string
	reviewed map[string]any
}

func (s *approveServer) record(r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls = append(s.calls, r.Method+" "+r.URL.Path+" "+r.Header.Get("Authorization"))
}

func (s *approveServer) recorded() []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]string(nil), s.calls...)
}

func (s *approveServer) start(t *testing.T, recorder ...requestlog.Recorder) *github.Client {
	t.Helper()

	refuse := func(w http.ResponseWriter, r *http.Request, status int, message string) {
		w.Header().Set("Content-Type", "application/json")
		if r.Header.Get("Authorization") == "Bearer user-token" {
			for header, value := range s.refusalHeaders {
				w.Header().Set(header, value)
			}
		}
		w.WriteHeader(status)
		writeJSON(t, w, map[string]any{"message": message})
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /repos/alrayyes/a/actions/runs/9", func(w http.ResponseWriter, r *http.Request) {
		s.record(r)
		writeJSON(t, w, heldRun(9))
	})
	mux.HandleFunc("GET /repos/alrayyes/a/pulls/4", func(w http.ResponseWriter, r *http.Request) {
		s.record(r)
		writeJSON(t, w, map[string]any{"number": 4, "head": map[string]any{
			"sha": cmp.Or(s.prHead, "abc123"), "ref": cmp.Or(s.prBranch, "feature"),
			"repo": map[string]any{"full_name": cmp.Or(s.prRepo, "someone/a")},
		}})
	})
	mux.HandleFunc("POST /repos/alrayyes/a/actions/runs/9/approve", func(w http.ResponseWriter, r *http.Request) {
		s.record(r)
		if s.approveStatus != 0 {
			refuse(w, r, s.approveStatus, "This run is not from a fork pull request")

			return
		}
		w.WriteHeader(http.StatusCreated)
		writeJSON(t, w, map[string]any{})
	})
	mux.HandleFunc("GET /repos/alrayyes/a/actions/runs/9/pending_deployments", func(w http.ResponseWriter, r *http.Request) {
		s.record(r)
		if s.pendingStatus != 0 {
			refuse(w, r, s.pendingStatus, "Not Found")

			return
		}
		writeJSON(t, w, s.pending)
	})
	mux.HandleFunc("POST /repos/alrayyes/a/actions/runs/9/pending_deployments", func(w http.ResponseWriter, r *http.Request) {
		s.record(r)
		if s.reviewStatus != 0 {
			refuse(w, r, s.reviewStatus, "You may not review this deployment")

			return
		}
		s.mu.Lock()
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&s.reviewed))
		s.mu.Unlock()
		writeJSON(t, w, []map[string]any{})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("app-token", srv.URL, recorder...)
}

func heldRun(id int64) map[string]any {
	return map[string]any{"id": id, "head_sha": "abc123", "head_branch": "feature", "head_repository": map[string]any{"full_name": "someone/a"}}
}

func approval(number int) dashboard.RunApproval {
	return dashboard.RunApproval{RunID: 9, Number: number, HeadSHA: "abc123"}
}

func environment(id int64, canApprove bool) map[string]any {
	return map[string]any{"environment": map[string]any{"id": id, "name": "production"}, "current_user_can_approve": canApprove}
}

func TestApproveRun_AHeldRun_IsReadThenApproved(t *testing.T) {
	t.Parallel()
	s := &approveServer{}
	client := s.start(t)

	require.NoError(t, client.ApproveRun(t.Context(), "alrayyes", "a", approval(0)))

	assert.Equal(t, []string{
		"GET /repos/alrayyes/a/actions/runs/9 Bearer app-token",
		"POST /repos/alrayyes/a/actions/runs/9/approve Bearer app-token",
	}, s.recorded())
}

func TestApproveRun_AWaitingDeployment_IsReviewedAsTheLinkedUser(t *testing.T) {
	t.Parallel()
	s := &approveServer{approveStatus: http.StatusForbidden, pending: []map[string]any{environment(1, true), environment(2, false), environment(3, true)}}
	client := s.start(t)
	client.SetCommandBearer(func() (string, error) { return "user-token", nil })

	require.NoError(t, client.ApproveRun(t.Context(), "alrayyes", "a", approval(0)))

	assert.Equal(t, []string{
		"GET /repos/alrayyes/a/actions/runs/9 Bearer app-token",
		"POST /repos/alrayyes/a/actions/runs/9/approve Bearer app-token",
		"GET /repos/alrayyes/a/actions/runs/9/pending_deployments Bearer user-token",
		"POST /repos/alrayyes/a/actions/runs/9/pending_deployments Bearer user-token",
	}, s.recorded())
	assert.Equal(t, []any{float64(1), float64(3)}, s.reviewed["environment_ids"])
	assert.Equal(t, "approved", s.reviewed["state"])
	assert.NotEmpty(t, s.reviewed["comment"])
}

func TestApproveRun_ADeploymentTheUserMayNotReview_SaysWhy(t *testing.T) {
	t.Parallel()
	s := &approveServer{approveStatus: http.StatusForbidden, pending: []map[string]any{environment(1, false)}}

	err := s.start(t).ApproveRun(t.Context(), "alrayyes", "a", approval(0))

	var notAllowed *dashboard.ApprovalNotAllowedError
	require.ErrorAs(t, err, &notAllowed)
	assert.Len(t, s.recorded(), 3, "nothing is reviewed")
}

func TestApproveRun_ARefusedReview_KeepsGitHubsReason(t *testing.T) {
	t.Parallel()
	s := &approveServer{approveStatus: http.StatusForbidden, pending: []map[string]any{environment(1, true)}, reviewStatus: http.StatusUnprocessableEntity}

	err := s.start(t).ApproveRun(t.Context(), "alrayyes", "a", approval(0))

	require.ErrorContains(t, err, "You may not review this deployment")
}

func TestApproveRun_ARefusalWithNothingWaiting_KeepsTheFirstReason(t *testing.T) {
	t.Parallel()
	s := &approveServer{approveStatus: http.StatusForbidden, pending: []map[string]any{}}

	err := s.start(t).ApproveRun(t.Context(), "alrayyes", "a", approval(0))

	require.ErrorContains(t, err, "This run is not from a fork pull request")
}

func TestApproveRun_DeploymentsTheLinkedUserCantRead_SaysSo(t *testing.T) {
	t.Parallel()
	s := &approveServer{approveStatus: http.StatusForbidden, pendingStatus: http.StatusNotFound}
	client := s.start(t)
	client.SetCommandBearer(func() (string, error) { return "user-token", nil })

	err := client.ApproveRun(t.Context(), "alrayyes", "a", approval(0))

	var notAllowed *dashboard.ApprovalNotAllowedError
	require.ErrorAs(t, err, &notAllowed)
	assert.Contains(t, notAllowed.Reason, "linked GitHub account can't read")
}

func TestApproveRun_AFailedReadOfDeployments_IsTheAnswer(t *testing.T) {
	t.Parallel()
	s := &approveServer{approveStatus: http.StatusForbidden, pendingStatus: http.StatusBadGateway}

	err := s.start(t).ApproveRun(t.Context(), "alrayyes", "a", approval(0))

	require.ErrorContains(t, err, "pending_deployments")
}

func TestApproveRun_DeploymentsTheAppCantRead_KeepsTheFirstReason(t *testing.T) {
	t.Parallel()
	s := &approveServer{approveStatus: http.StatusForbidden, pendingStatus: http.StatusForbidden}

	err := s.start(t).ApproveRun(t.Context(), "alrayyes", "a", approval(0))

	require.ErrorContains(t, err, "This run is not from a fork pull request")
}

// The linked user's budget is their own, so a refusal of their call must not
// be taken for this Client's.
func TestApproveRun_ARefusalOfTheUsersCall_LeavesThisClientsBudget(t *testing.T) {
	t.Parallel()
	cases := map[string]*approveServer{
		"reading": {pendingStatus: http.StatusNotFound},
		"review":  {pending: []map[string]any{environment(1, true)}, reviewStatus: http.StatusUnprocessableEntity},
		"used up": {pendingStatus: http.StatusForbidden},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			remaining := "7"
			if name == "used up" {
				remaining = "0"
			}
			s := tc
			s.approveStatus = http.StatusForbidden
			s.refusalHeaders = map[string]string{
				"X-RateLimit-Limit": "5000", "X-RateLimit-Remaining": remaining,
				"X-RateLimit-Reset": "4102444800", "X-RateLimit-Resource": "core",
			}
			rec := &fakeRecorder{}
			client := s.start(t, rec)
			client.SetCommandBearer(func() (string, error) { return "user-token", nil })

			require.Error(t, client.ApproveRun(t.Context(), "alrayyes", "a", approval(0)))

			entries := rec.all()
			last := entries[len(entries)-1]
			assert.Contains(t, last.Endpoint, "pending_deployments")
			assert.Nil(t, last.RateLimitRemaining)
			_, rest := client.LatestBudgets("alrayyes", "a")
			assert.Nil(t, rest)
		})
	}
}

// With no usable link there is nobody to ask as, so the App reads, and the
// answer says to link an account.
func TestApproveRun_WithNoUsableLink_SaysToLinkAnAccount(t *testing.T) {
	t.Parallel()
	s := &approveServer{approveStatus: http.StatusForbidden, pending: []map[string]any{environment(1, false)}}
	client := s.start(t)
	client.ActAsApp()
	client.SetCommandBearer(func() (string, error) { return "", errors.New("not linked") })

	err := client.ApproveRun(t.Context(), "alrayyes", "a", approval(0))

	var notAllowed *dashboard.ApprovalNotAllowedError
	require.ErrorAs(t, err, &notAllowed)
	assert.Contains(t, notAllowed.Reason, "link your GitHub account")
}

// An App is not a reviewer and never reviews, whatever GitHub answers it.
func TestApproveRun_AnAppWithNoLinkedAccount_ReviewsNothing(t *testing.T) {
	t.Parallel()
	s := &approveServer{approveStatus: http.StatusForbidden, pending: []map[string]any{environment(1, true)}}
	client := s.start(t)
	client.ActAsApp()

	err := client.ApproveRun(t.Context(), "alrayyes", "a", approval(0))

	var notAllowed *dashboard.ApprovalNotAllowedError
	require.ErrorAs(t, err, &notAllowed)
	assert.Contains(t, notAllowed.Reason, "link your GitHub account")
	for _, call := range s.recorded() {
		assert.NotContains(t, call, "POST /repos/alrayyes/a/actions/runs/9/pending_deployments")
	}
}

func TestApproveRun_AServerError_AsksNothingElse(t *testing.T) {
	t.Parallel()
	s := &approveServer{approveStatus: http.StatusBadGateway}

	require.Error(t, s.start(t).ApproveRun(t.Context(), "alrayyes", "a", approval(0)))

	assert.Len(t, s.recorded(), 2)
}

func TestApproveRun_ForThePullRequestItBelongsTo_IsApproved(t *testing.T) {
	t.Parallel()
	s := &approveServer{}

	require.NoError(t, s.start(t).ApproveRun(t.Context(), "alrayyes", "a", approval(4)))

	assert.Len(t, s.recorded(), 3)
}

func TestApproveRun_ForAnotherCommit_ApprovesNothing(t *testing.T) {
	t.Parallel()
	cases := map[string]struct {
		server *approveServer
		ask    dashboard.RunApproval
	}{
		"the run is for another commit":  {&approveServer{}, dashboard.RunApproval{RunID: 9, HeadSHA: "def456"}},
		"the pull request has moved on":  {&approveServer{prHead: "def456"}, approval(4)},
		"the run is for another request": {&approveServer{prBranch: "other"}, approval(4)},
		"the branch is another fork's":   {&approveServer{prRepo: "other/a"}, approval(4)},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			err := tc.server.start(t).ApproveRun(t.Context(), "alrayyes", "a", tc.ask)

			var stale *dashboard.ApprovalStaleError
			require.ErrorAs(t, err, &stale)
			for _, call := range tc.server.recorded() {
				assert.NotContains(t, call, "POST ")
			}
		})
	}
}

// A held workflow names its run, which is what approving it takes, and the
// approval drops the remembered answer so the next read asks again.
func TestApproveRun_TheHeldCheckNamesItsRun_AndIsReadAgainAfterwards(t *testing.T) {
	t.Parallel()
	var approved atomic.Bool
	var lookups atomic.Int32
	mux := checksMux(t, "BLOCKED", []string{"check", "ci"}, []map[string]any{completedRun("check")}, &lookups)
	mux.HandleFunc("/repos/alrayyes/a/pulls/25", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 25, "head": map[string]string{"sha": "cafef00d"}, "base": map[string]string{"ref": "main"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		runs := []map[string]any{}
		if !approved.Load() {
			runs = append(runs, map[string]any{"id": 9, "name": "ci", "head_sha": "abc123", "head_repository": map[string]any{"owner": map[string]any{"login": "someone"}}, "status": "completed", "conclusion": "action_required"})
		}
		writeJSON(t, w, map[string]any{"total_count": len(runs), "workflow_runs": runs})
	})
	mux.HandleFunc("GET /repos/alrayyes/a/actions/runs/9", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, heldRun(9))
	})
	mux.HandleFunc("POST /repos/alrayyes/a/actions/runs/9/approve", func(w http.ResponseWriter, _ *http.Request) {
		approved.Store(true)
		w.WriteHeader(http.StatusCreated)
		writeJSON(t, w, map[string]any{})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	client := github.NewClient("test-token", srv.URL)
	client.Fetch(t.Context())

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 25)
	require.NoError(t, err)
	var runID int64
	for _, c := range checks {
		if c.State == dashboard.CheckAwaitingApproval {
			runID = c.RunID
			assert.True(t, c.Approvable)
			assert.Equal(t, "abc123", c.HeadSHA)
			assert.Equal(t, "someone", c.HeadOwner)
		}
	}
	require.Equal(t, int64(9), runID)

	require.NoError(t, client.ApproveRun(t.Context(), "alrayyes", "a", dashboard.RunApproval{RunID: runID, HeadSHA: "abc123"}))

	assertNotWaiting(t, client)
}
