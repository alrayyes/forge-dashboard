package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestReadDelivery_WorkflowRunSaysWhatStartedTheRun(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}`
	for _, action := range []string{"requested", "in_progress", "completed"} {
		got := delivery("workflow_run", `{"action":"`+action+`","workflow_run":{"id":900,"event":"pull_request"},`+repo+`}`)

		assert.Equal(t, &dashboard.RunStart{Forge: dashboard.ForgeGitHub, Repo: "o/r", RunID: 900, Event: "pull_request"},
			got.RunStart, action)
		assert.Empty(t, got.CheckFacts, "a run is not a check")
	}

	for name, body := range map[string]string{
		"no run":     `{"action":"completed",` + repo + `}`,
		"no id":      `{"workflow_run":{"event":"push"},` + repo + `}`,
		"no event":   `{"workflow_run":{"id":900},` + repo + `}`,
		"no repo":    `{"workflow_run":{"id":900,"event":"push"}}`,
		"not json":   `nope`,
		"bad field":  `{"workflow_run":{"id":900,"event":"push","id":"x"},` + repo + `}`,
		"wrong type": `{"workflow_run":{"id":"900","event":"push"},` + repo + `}`,
	} {
		assert.Nil(t, delivery("workflow_run", body).RunStart, name)
	}
}

func TestReadDelivery_WorkflowRunWithNoDisplayTitleNamesNoWorkflow(t *testing.T) {
	t.Parallel()

	got := delivery("workflow_run", `{"action":"requested","workflow_run":{"id":900,"event":"push","name":"CI"},`+
		`"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`)

	assert.Empty(t, got.RunStart.Workflow, "a title that wasn't said can't show the name is the workflow's")
}
