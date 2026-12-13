package github_test

import (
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

const repoBody = `"repository":{"name":"a","full_name":"alrayyes/a","owner":{"login":"alrayyes"}}`

// queuedAfterApproval is what GitHub sends a few seconds after a held run is
// approved (#7099): a check run of the run's second attempt, still queued.
const queuedAfterApproval = `{"action":"created","check_run":{"id":77,"name":"ci","head_sha":"cafef00d",` +
	`"status":"queued","html_url":"https://github.com/alrayyes/a/actions/runs/9/job/77",` +
	`"app":{"id":15368,"slug":"github-actions"}},` + repoBody + `}`

// heldAgain is the delivery for the first attempt, arriving a second time.
const heldAgain = `{"action":"completed","workflow_run":{"id":9,"head_sha":"cafef00d","head_branch":"fix",` +
	`"status":"completed","conclusion":"action_required","run_attempt":1,` +
	`"head_repository":{"full_name":"alrayyes/a"}},` + repoBody + `}`

// approvableRun is a blocked pull request whose run is held until approve is
// set, with the runs read answering answer in between.
type approvableRun struct {
	approved atomic.Bool
	// before runs once, after a runs read has its answer and before it is sent.
	before func()
	// ran is a flag and not a sync.Once: before may read the runs itself, and a
	// Once would hold that read until before returned.
	ran atomic.Bool
}

func (a *approvableRun) client(t *testing.T) *github.Client {
	t.Helper()

	var lookups atomic.Int32
	mux := checksMux(t, "BLOCKED", []string{"check", "ci"}, []map[string]any{completedRun("check")}, &lookups)
	mux.HandleFunc("/repos/alrayyes/a/pulls/25", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 25, "head": map[string]string{"sha": "cafef00d"}, "base": map[string]string{"ref": "main"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		runs := []map[string]any{}
		if !a.approved.Load() {
			runs = append(runs, map[string]any{"name": "ci", "status": "completed", "conclusion": "action_required"})
		}
		if a.before != nil && a.ran.CompareAndSwap(false, true) {
			a.before()
		}
		writeJSON(t, w, map[string]any{"total_count": len(runs), "workflow_runs": runs})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", "", srv.URL)
}

func assertNotWaiting(t *testing.T, client *github.Client) {
	t.Helper()

	result := client.Fetch(t.Context())
	require.Len(t, result.PullRequests, 1)
	assert.NotEqual(t, dashboard.ApprovalWaitWaiting, result.PullRequests[0].RunAwaitingApproval, "the row")
	assert.Equal(t, dashboard.CIPending, result.PullRequests[0].CI, "the row")

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 25)
	require.NoError(t, err)
	for _, c := range checks {
		assert.NotEqual(t, dashboard.CheckAwaitingApproval, c.State, "the checks dialog")
	}
}

func isWaiting(t *testing.T, client *github.Client) bool {
	t.Helper()

	result := client.Fetch(t.Context())
	require.Len(t, result.PullRequests, 1)

	return result.PullRequests[0].RunAwaitingApproval == dashboard.ApprovalWaitWaiting
}

func TestApproval_TheQueuedCheckRunDeliveryStopsTheWait_AndARedeliveredHeldRunKeepsItStopped(t *testing.T) {
	t.Parallel()

	forge := &approvableRun{}
	client := forge.client(t)
	agg := dashboard.NewAggregator([]dashboard.Source{client})
	require.True(t, isWaiting(t, client))

	forge.approved.Store(true)
	agg.RecordCheckFacts(delivery("check_run", queuedAfterApproval).CheckFacts)

	assertNotWaiting(t, client)

	held := delivery("workflow_run", heldAgain)
	require.NotNil(t, held.Change)
	agg.Delivered(*held.Change)

	assertNotWaiting(t, client)
}

// A runs read begun before the approval can answer after the delivery that says
// the run is queued. Its answer is old, and must not be remembered.
func TestApproval_AReadInFlightDuringTheDelivery_IsNotRemembered(t *testing.T) {
	t.Parallel()

	for name, event := range map[string]string{"check run": queuedAfterApproval, "workflow run": heldAgain} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			forge := &approvableRun{}
			client := forge.client(t)
			agg := dashboard.NewAggregator([]dashboard.Source{client})
			forge.before = func() {
				forge.approved.Store(true)
				d := delivery(strings.ReplaceAll(name, " ", "_"), event)
				agg.RecordCheckFacts(d.CheckFacts)
				if d.Change != nil {
					agg.Delivered(*d.Change)
				}
			}
			require.True(t, isWaiting(t, client), "the read that began before the approval")

			assertNotWaiting(t, client)
		})

		t.Run(name+", after a later read", func(t *testing.T) {
			t.Parallel()

			forge := &approvableRun{}
			client := forge.client(t)
			agg := dashboard.NewAggregator([]dashboard.Source{client})
			forge.before = func() {
				forge.approved.Store(true)
				d := delivery(strings.ReplaceAll(name, " ", "_"), event)
				agg.RecordCheckFacts(d.CheckFacts)
				if d.Change != nil {
					agg.Delivered(*d.Change)
				}
				// A second read, begun after the delivery, answers first.
				_, err := client.ListChecks(t.Context(), "alrayyes", "a", 25)
				assert.NoError(t, err)
			}
			require.True(t, isWaiting(t, client), "the read that began before the approval")

			assertNotWaiting(t, client)
		})
	}
}

func TestApproval_OnADefaultBranch_TheQueuedCheckRunDeliveryStopsTheWait(t *testing.T) {
	t.Parallel()

	const head = "d77a71648ce53adf4e77dc02ce7c434f55538953"
	var approved atomic.Bool
	var requests atomic.Int32
	srv := heldBranchServer(t, &requests, func(w http.ResponseWriter, _ *http.Request) {
		runs := []map[string]any{}
		if !approved.Load() {
			runs = append(runs, map[string]any{"id": 9, "name": "ci", "workflow_id": 7, "conclusion": "action_required"})
		}
		writeJSON(t, w, map[string]any{"total_count": len(runs), "workflow_runs": runs})
	})
	client := github.NewClient("test-token", "", srv.URL)
	agg := dashboard.NewAggregator([]dashboard.Source{client})
	before := client.Fetch(t.Context())
	require.Len(t, before.MainBranches, 1)
	require.Equal(t, dashboard.MainBranchAwaitingApproval, before.MainBranches[0].Status)

	approved.Store(true)
	agg.RecordCheckFacts(delivery("check_run", strings.ReplaceAll(queuedAfterApproval, "cafef00d", head)).CheckFacts)

	after := client.Fetch(t.Context())
	require.Len(t, after.MainBranches, 1)
	assert.NotEqual(t, dashboard.MainBranchAwaitingApproval, after.MainBranches[0].Status)
}
