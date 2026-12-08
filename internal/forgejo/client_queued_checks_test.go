package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Forgejo says pending for a queued job and a running one alike, so only a
// run's or a job's own status confirms that a check has not started (#6297).
// Queued counts those, inside Waiting.
func TestListOpenPullRequests_CountsTheConfirmedQueuedChecks(t *testing.T) {
	t.Parallel()

	pending := func(run, job int) map[string]string {
		return jobStatus("pending", []string{"ci / lint (pull_request)", "ci / test (pull_request)", "ci / build (pull_request)"}[job], run, job)
	}
	external := map[string]string{"status": "pending", "context": "external/scan"}

	tests := []struct {
		name string
		f    forge
		want dashboard.CheckCounts
	}{
		{
			name: "queued and blocked jobs of a running run, with and without a status",
			f: forge{
				statuses: []map[string]string{pending(2, 0), pending(2, 1)},
				runs:     []map[string]any{actionsRun(12, 2, "running", nil)},
				jobs:     map[int][]string{12: {"running", "waiting", "blocked"}},
			},
			want: dashboard.CheckCounts{Running: 1, Waiting: 2, Queued: 2},
		},
		{
			name: "a run that has not started confirms its pending statuses",
			f: forge{
				statuses: []map[string]string{pending(2, 0), pending(2, 1)},
				runs:     []map[string]any{actionsRun(12, 2, "waiting", nil)},
			},
			want: dashboard.CheckCounts{Waiting: 2, Queued: 2},
		},
		{
			name: "a blocked run too",
			f: forge{
				statuses: []map[string]string{pending(2, 0)},
				runs:     []map[string]any{actionsRun(12, 2, "blocked", nil)},
			},
			want: dashboard.CheckCounts{Waiting: 1, Queued: 1},
		},
		{
			name: "a run in the unknown status confirms nothing",
			f: forge{
				statuses: []map[string]string{pending(2, 0)},
				runs:     []map[string]any{actionsRun(12, 2, "unknown", nil)},
			},
			want: dashboard.CheckCounts{Waiting: 1},
		},
		{
			name: "a job in the unknown status is not confirmed",
			f: forge{
				statuses: []map[string]string{pending(2, 0)},
				runs:     []map[string]any{actionsRun(12, 2, "running", nil)},
				jobs:     map[int][]string{12: {"unknown", "unknown"}},
			},
			want: dashboard.CheckCounts{Waiting: 2},
		},
		{
			name: "a pending status from external CI is not queued",
			f: forge{
				statuses: []map[string]string{external, pending(2, 0)},
				runs:     []map[string]any{actionsRun(12, 2, "waiting", nil)},
			},
			want: dashboard.CheckCounts{Waiting: 2, Queued: 1},
		},
		{
			name: "jobs that can't be read confirm nothing",
			f: forge{
				statuses: []map[string]string{pending(2, 0)},
				runs:     []map[string]any{actionsRun(12, 2, "running", nil)},
				jobs:     map[int][]string{12: {"error"}},
			},
			want: dashboard.CheckCounts{Waiting: 1},
		},
		{
			name: "queued is never more than waiting",
			f: forge{
				statuses: []map[string]string{pending(2, 0), external},
				runs:     []map[string]any{actionsRun(12, 2, "running", nil), actionsRun(13, 3, "running", map[string]any{"workflow_id": "other.yml"})},
				jobs:     map[int][]string{12: {"waiting"}, 13: {"running", "running"}},
			},
			want: dashboard.CheckCounts{Running: 2},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			tt.f.state = "pending"

			assert.Equal(t, tt.want, tt.f.pullRequest(t).Checks)
		})
	}
}

// Confirming a queued job reads nothing the running split did not already.
func TestListOpenPullRequests_ConfirmingQueuedChecksCostsNoRequest(t *testing.T) {
	t.Parallel()
	f := forge{
		statuses: []map[string]string{
			jobStatus("pending", "ci / lint (pull_request)", 2, 0),
			jobStatus("pending", "ci / test (pull_request)", 3, 0),
		},
		runs:  []map[string]any{actionsRun(12, 2, "running", nil), actionsRun(13, 3, "waiting", map[string]any{"workflow_id": "other.yml"})},
		jobs:  map[int][]string{12: {"waiting"}, 13: {"waiting"}},
		state: "pending",
	}
	s := f.serve(t)

	got := s.pullRequest(t)

	require.Equal(t, 2, got.Checks.Queued)
	assert.Equal(t, int32(1), s.runReads.Load())
	assert.Equal(t, int32(1), s.jobReads.Load())
}

// A required context nothing has reported may never run, so it waits without
// being known as queued.
func TestListOpenPullRequests_AnUnreportedRequiredContextIsNotQueued(t *testing.T) {
	t.Parallel()
	f := passedJobForge()
	f.required = []string{"deploy/gate"}

	got := f.pullRequest(t)

	assert.Equal(t, 1, got.Checks.Waiting)
	assert.Zero(t, got.Checks.Queued)
}
