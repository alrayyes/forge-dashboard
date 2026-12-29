package github

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// stagedRun is run 9, which may be held for approval first and then waits on
// one environment at a time.
type stagedRun struct {
	refuseHeld  bool
	environment atomic.Int64
}

func (s *stagedRun) start(t *testing.T) *Client {
	t.Helper()
	answer := func(w http.ResponseWriter, status int, body any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		assert.NoError(t, json.NewEncoder(w).Encode(body))
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /repos/o/r/actions/runs/9", func(w http.ResponseWriter, _ *http.Request) {
		answer(w, http.StatusOK, map[string]any{"id": 9, "head_sha": "abc"})
	})
	mux.HandleFunc("POST /repos/o/r/actions/runs/9/approve", func(w http.ResponseWriter, _ *http.Request) {
		if s.refuseHeld {
			answer(w, http.StatusForbidden, map[string]any{"message": "not a fork run"})

			return
		}
		answer(w, http.StatusCreated, map[string]any{})
	})
	mux.HandleFunc("GET /repos/o/r/actions/runs/9/pending_deployments", func(w http.ResponseWriter, _ *http.Request) {
		answer(w, http.StatusOK, []map[string]any{{
			"environment": map[string]any{"id": s.environment.Load()}, "current_user_can_approve": true,
			"reviewers": []map[string]any{{"type": "User"}},
		}})
	})
	mux.HandleFunc("POST /repos/o/r/actions/runs/9/pending_deployments", func(w http.ResponseWriter, _ *http.Request) {
		answer(w, http.StatusOK, []map[string]any{})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return NewClient("token", srv.URL)
}

var (
	heldRead    = heldAnswer{held: true, checks: []dashboard.Check{{RunID: 9, Name: "ci"}}}
	waitingRead = heldAnswer{waiting: []waitingRun{{id: 9, name: "ci"}}}
)

// seen is what a row lists once the runs read answers with read.
func seen(t *testing.T, c *Client, read heldAnswer) *dashboard.Approval {
	t.Helper()
	c.requiredChecks.storeRuns("abc", read, time.Now())

	return c.approvalOf(t.Context(), "o", "r", "abc")
}

func approveRun(t *testing.T, c *Client) {
	t.Helper()
	require.NoError(t, c.ApproveRun(t.Context(), "o", "r", dashboard.RunApproval{RunID: 9, HeadSHA: "abc"}))
}

func TestApprovalOf_AnApprovedHeldRun_ListsItsEnvironmentGate(t *testing.T) {
	t.Parallel()
	s := &stagedRun{}
	s.environment.Store(1)
	c := s.start(t)

	approveRun(t, c)

	assert.Nil(t, seen(t, c, heldRead), "GitHub can go on calling an approved run held")
	gate := seen(t, c, waitingRead)
	require.NotNil(t, gate)
	assert.True(t, gate.Runs[0].Deployment)
}

func TestApprovalOf_AnApprovedDeployment_ListsTheNextEnvironment(t *testing.T) {
	t.Parallel()
	s := &stagedRun{refuseHeld: true}
	s.environment.Store(1)
	c := s.start(t)
	require.NotNil(t, seen(t, c, waitingRead))

	approveRun(t, c)

	assert.Nil(t, seen(t, c, waitingRead), "GitHub can go on calling an approved deployment waiting")

	s.environment.Store(2)
	c.Forget(dashboard.Fact{Kind: dashboard.FactCheck, Commit: "abc"})

	assert.NotNil(t, seen(t, c, waitingRead))
}

// A read of the deployments in flight during the approval answers with what
// was approved, and must not stand in for the next read.
func TestStoreReview_AReadBegunBeforeAnApproval_IsNotKept(t *testing.T) {
	t.Parallel()
	c := NewClient("token", "")
	began := time.Now()
	c.requiredChecks.noteApproved(9, []int64{1}, nil)

	c.requiredChecks.storeReview("o/a", 9, "abc", dashboard.ReviewWait{Environments: []dashboard.ReviewEnvironment{{ID: 1, CanApprove: true}}}, began)

	_, kept := c.requiredChecks.cachedReview(9)
	assert.False(t, kept)
}

func TestStoreReview_AReadBegunBeforeACheckDelivery_IsNotKept(t *testing.T) {
	t.Parallel()
	c := NewClient("token", "")
	c.requiredChecks.storeRuns("abc", waitingRead, time.Now())
	began := time.Now()
	c.Forget(dashboard.Fact{Kind: dashboard.FactCheck, Commit: "abc"})

	c.requiredChecks.storeReview("o/a", 9, "abc", dashboard.ReviewWait{}, began)

	_, kept := c.requiredChecks.cachedReview(9)
	assert.False(t, kept)
}
