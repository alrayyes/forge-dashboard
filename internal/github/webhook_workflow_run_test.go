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
		event string
		body  string
		want  *dashboard.WorkflowRunSeen
	}{
		"started":                      {"workflow_run", `{"action":"in_progress","workflow_run":{"id":9,"path":".github/workflows/nightly.yml"},` + repo + `}`, &dashboard.WorkflowRunSeen{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Workflow: "nightly.yml"}},
		"no path":                      {"workflow_run", `{"action":"requested","workflow_run":{"id":9},` + repo + `}`, &dashboard.WorkflowRunSeen{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"}},
		"not a run":                    {"workflow_run", `{"action":"opened",` + repo + `}`, nil},
		"no repository":                {"workflow_run", `{"action":"requested","workflow_run":{"id":9}}`, nil},
		"a deployment status of a run": {"deployment_status", `{"action":"created","deployment_status":{"state":"waiting"},"workflow_run":{"id":9,"path":".github/workflows/nightly.yml"},` + repo + `}`, &dashboard.WorkflowRunSeen{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Workflow: "nightly.yml"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := github.ReadDelivery(http.Header{"X-Github-Event": {tt.event}}, []byte(tt.body))

			assert.Equal(t, tt.want, got.WorkflowRun)
		})
	}
}
