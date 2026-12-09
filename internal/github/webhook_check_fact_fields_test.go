package github_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestReadDelivery_CheckRunFactHoldsThePageJobAndTimesTheDeliverySaid(t *testing.T) {
	t.Parallel()

	body := checkRunBody(t, map[string]any{
		"started_at": "2026-12-09T10:00:00Z", "completed_at": "2026-12-09T10:05:30Z",
	})
	got := delivery("check_run", body).CheckFacts
	require.Len(t, got, 1)

	t.Run("url", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "https://github.com/o/r/actions/runs/900/job/77", got[0].URL)
	})
	t.Run("job id", func(t *testing.T) {
		t.Parallel()
		assert.EqualValues(t, 77, got[0].JobID)
	})
	t.Run("started at", func(t *testing.T) {
		t.Parallel()
		require.NotNil(t, got[0].StartedAt)
		assert.True(t, time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC).Equal(*got[0].StartedAt))
	})
	t.Run("completed at", func(t *testing.T) {
		t.Parallel()
		require.NotNil(t, got[0].CompletedAt)
		assert.True(t, time.Date(2026, 12, 9, 10, 5, 30, 0, time.UTC).Equal(*got[0].CompletedAt))
	})
}

func TestReadDelivery_CheckRunFactLeavesAMissingFieldAtItsZeroValue(t *testing.T) {
	t.Parallel()

	t.Run("no times", func(t *testing.T) {
		t.Parallel()
		got := delivery("check_run", checkRunBody(t, nil)).CheckFacts
		require.Len(t, got, 1)
		assert.Nil(t, got[0].StartedAt)
		assert.Nil(t, got[0].CompletedAt)
	})
	t.Run("a null completion time", func(t *testing.T) {
		t.Parallel()
		got := delivery("check_run", checkRunBody(t, map[string]any{
			"status": "in_progress", "conclusion": nil, "started_at": "2026-12-09T10:00:00Z", "completed_at": nil,
		})).CheckFacts
		require.Len(t, got, 1)
		assert.Nil(t, got[0].CompletedAt)
	})
	t.Run("another app's check has no job id", func(t *testing.T) {
		t.Parallel()
		got := delivery("check_run", checkRunBody(t, map[string]any{
			"app": map[string]any{"slug": "codecov"}, "html_url": "https://codecov.io/x",
		})).CheckFacts
		require.Len(t, got, 1)
		assert.Zero(t, got[0].JobID)
	})
}

func TestReadDelivery_WorkflowRunSaysItsWorkflowNameAndNumber(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}`
	run := func(name, title string) *dashboard.RunStart {
		return delivery("workflow_run", `{"action":"requested","workflow_run":{"id":900,"event":"push","name":"`+name+
			`","display_title":"`+title+`","run_number":42},`+repo+`}`).RunStart
	}

	t.Run("run name is the run's own name, as a read gives it", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "CI", run("CI", "fix: a thing").RunName)
	})
	t.Run("workflow is named when the run's name is the workflow's", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "CI", run("CI", "fix: a thing").Workflow)
	})
	t.Run("workflow is left empty when the name is the run's title", func(t *testing.T) {
		t.Parallel()
		assert.Empty(t, run("Release 1.2", "Release 1.2").Workflow)
	})
	t.Run("run number", func(t *testing.T) {
		t.Parallel()
		assert.EqualValues(t, 42, run("CI", "fix: a thing").RunNumber)
	})
}
