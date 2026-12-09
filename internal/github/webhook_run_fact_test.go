package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

const runFactRepo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}`

func runFactBody(action, status, conclusion string) string {
	return `{"action":"` + action + `","workflow_run":{"id":900,"head_sha":"abc1234","status":"` + status +
		`","conclusion":` + conclusion + `,"run_attempt":2},` + runFactRepo + `}`
}

func TestReadDelivery_WorkflowRunSaysWhichRunOfWhichCommit(t *testing.T) {
	t.Parallel()

	got := delivery("workflow_run", runFactBody("in_progress", "in_progress", "null")).Run

	assert.Equal(t, dashboard.RunFact{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Commit: "abc1234", RunID: 900, Attempt: 2,
		Status: dashboard.CheckStatusInProgress,
	}, *got)
}

func TestReadDelivery_RequestedRunIsQueued(t *testing.T) {
	t.Parallel()

	got := delivery("workflow_run", runFactBody("requested", "requested", "null")).Run

	assert.Equal(t, dashboard.CheckStatusQueued, got.Status)
}

func TestReadDelivery_CompletedRunCarriesItsConclusion(t *testing.T) {
	t.Parallel()

	got := delivery("workflow_run", runFactBody("completed", "completed", `"failure"`)).Run

	assert.Equal(t, dashboard.CheckConclusionFailure, got.Conclusion)
}

func TestReadDelivery_ActionRequiredRunIsHeld(t *testing.T) {
	t.Parallel()

	got := delivery("workflow_run", runFactBody("action_required", "completed", `"action_required"`)).Run

	assert.True(t, got.Held())
}

func TestReadDelivery_ActionRequiredActionHoldsARunWhoseBodyLacksTheConclusion(t *testing.T) {
	t.Parallel()

	got := delivery("workflow_run", runFactBody("action_required", "requested", "null")).Run

	assert.True(t, got.Held())
}

func TestReadDelivery_WaitingRunIsHeld(t *testing.T) {
	t.Parallel()

	got := delivery("workflow_run", runFactBody("requested", "waiting", "null")).Run

	assert.True(t, got.Held())
}

func TestReadDelivery_WorkflowRunWithNoCommitSaysNoRun(t *testing.T) {
	t.Parallel()

	body := `{"action":"requested","workflow_run":{"id":900,"status":"queued"},` + runFactRepo + `}`

	assert.Nil(t, delivery("workflow_run", body).Run)
}

func TestReadDelivery_AnEventThatIsNotAWorkflowRunSaysNoRun(t *testing.T) {
	t.Parallel()

	body := `{"action":"completed","check_run":{"head_sha":"abc1234"},` + runFactRepo + `}`

	assert.Nil(t, delivery("check_run", body).Run)
}
