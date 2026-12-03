package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// cancelledGates is a commit of three finished workflows where two required
// jobs of one and the only job of another were cancelled, and no run replaced
// them. Forgejo records each as a failure status.
func cancelledGates() forge {
	return forge{
		statuses: []map[string]string{
			{"status": "success", "context": "renovate/stability-days"},
			jobStatus("failure", "audit / gate (pull_request)", 1, 0),
			jobStatus("failure", "ci / secrets (pull_request)", 2, 0),
			jobStatus("success", "ci / semgrep (pull_request)", 2, 1),
			jobStatus("failure", "ci / biome (pull_request)", 2, 2),
			jobStatus("success", "ci / checks (pull_request)", 2, 3),
			jobStatus("success", "ci / commits (pull_request)", 2, 4),
			jobStatus("success", "ci / build (pull_request)", 2, 5),
			jobStatus("skipped", "ci / deploy (pull_request)", 2, 6),
			jobStatus("skipped", "ci / preview (pull_request)", 2, 7),
			jobStatus("success", "test / unit (pull_request)", 3, 0),
		},
		runs: []map[string]any{
			actionsRun(11, 1, "cancelled", map[string]any{"workflow_id": "audit.yml"}),
			actionsRun(12, 2, "cancelled", map[string]any{"workflow_id": "ci.yml"}),
			actionsRun(13, 3, "success", map[string]any{"workflow_id": "test.yml"}),
		},
		jobs: map[int][]string{
			11: {"cancelled"},
			12: {"cancelled", "success", "cancelled", "success", "success", "success", "skipped", "skipped"},
			13: {"success"},
		},
		required: []string{"audit / gate (pull_request)", "ci / secrets (pull_request)", "ci / biome (pull_request)"},
	}
}

func TestListOpenPullRequests_CancelledRequiredJobsAreNotAPass(t *testing.T) {
	t.Parallel()

	got := cancelledGates().pullRequest(t)

	assert.Equal(t, dashboard.CICancelled, got.CI)
	assert.Equal(t, dashboard.CheckCounts{Passed: 8, Skipped: 2, Cancelled: 3}, got.Checks)
}

func TestListChecks_ListsEachCancelledRequiredJobAsCancelled(t *testing.T) {
	t.Parallel()

	checks, err := cancelledGates().serve(t).client.ListChecks(t.Context(), "alrayyes", "a", 12)

	require.NoError(t, err)
	var cancelled []string
	for _, c := range checks {
		if c.State == dashboard.CheckCancelled {
			cancelled = append(cancelled, c.Name)
		}
	}
	assert.ElementsMatch(t, []string{"gate", "secrets", "biome"}, cancelled)
}

func TestListOpenPullRequests_ACancelledJobAndABlockedOneWithNothingPassedReadCancelled(t *testing.T) {
	t.Parallel()
	f := forge{
		statuses: []map[string]string{
			jobStatus("failure", "ci / check (pull_request)", 2, 0),
			jobStatus("pending", "ci / deploy (pull_request)", 2, 1),
		},
		runs: []map[string]any{actionsRun(12, 2, "failure", nil)},
		jobs: map[int][]string{12: {"cancelled", "blocked"}},
	}

	got := f.pullRequest(t)

	assert.Equal(t, dashboard.CICancelled, got.CI)
	assert.Equal(t, dashboard.CheckCounts{Cancelled: 1, NotStarted: 1}, got.Checks)
}
