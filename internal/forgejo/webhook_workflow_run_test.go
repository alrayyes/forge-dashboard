package forgejo_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
)

func TestReadDelivery_ARunDeliveryNamesItsWorkflow(t *testing.T) {
	t.Parallel()

	body := `{"action":"failure","prior_status":"running","run":{"id":9,"workflow_id":"nightly.yml","repository":{"full_name":"alrayyes/a","name":"a","owner":{"login":"alrayyes"}}}}`

	got := forgejo.ReadDelivery(http.Header{"X-Forgejo-Event": {"action_run_failure"}}, []byte(body))

	assert.Equal(t, &dashboard.WorkflowRunSeen{Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Workflow: "nightly.yml"}, got.WorkflowRun)
}
