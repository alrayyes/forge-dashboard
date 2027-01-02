package github_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
)

func TestReadDelivery_AWorkflowRunNamesItsWorkflow(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"alrayyes/a","name":"a","owner":{"login":"alrayyes"}}`
	for name, tt := range map[string]struct {
		body string
		want *dashboard.WorkflowRunSeen
	}{
		"started":       {`{"action":"in_progress","workflow_run":{"id":9,"path":".github/workflows/nightly.yml"},` + repo + `}`, &dashboard.WorkflowRunSeen{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Workflow: "nightly.yml"}},
		"no path":       {`{"action":"requested","workflow_run":{"id":9},` + repo + `}`, &dashboard.WorkflowRunSeen{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"}},
		"not a run":     {`{"action":"opened",` + repo + `}`, nil},
		"no repository": {`{"action":"requested","workflow_run":{"id":9}}`, nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := github.ReadDelivery(http.Header{"X-Github-Event": {"workflow_run"}}, []byte(tt.body))

			assert.Equal(t, tt.want, got.WorkflowRun)
		})
	}
}
