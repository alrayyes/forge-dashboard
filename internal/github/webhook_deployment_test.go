package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const deploymentRepo = `"repository":{"full_name":"demo-lab/portal","default_branch":"main"}`

func deploymentStatus(state string) string {
	return `{"action":"created","deployment_status":{"state":"` + state + `"},"deployment":{"environment":"production"},` + deploymentRepo + `}`
}

func TestWebhookChange_ADeploymentThatFinished_NamesTheRepositoryAsADeploymentFact(t *testing.T) {
	t.Parallel()

	for _, state := range []string{"success", "failure", "error", "inactive"} {
		t.Run(state, func(t *testing.T) {
			t.Parallel()

			got, ok := github.WebhookChange([]byte(deploymentStatus(state)))

			require.True(t, ok)
			assert.Equal(t, []dashboard.Fact{{Kind: dashboard.FactDeployment, Forge: dashboard.ForgeGitHub, Repo: "demo-lab/portal"}}, got.Facts)
		})
	}
}

// An unfinished deployment is what its environment's row shows.
func TestWebhookChange_ADeploymentThatIsStillGoing_IsADeploymentFactToo(t *testing.T) {
	t.Parallel()

	for _, state := range []string{"queued", "waiting", "pending", "in_progress"} {
		t.Run(state, func(t *testing.T) {
			t.Parallel()

			got, ok := github.WebhookChange([]byte(deploymentStatus(state)))

			require.True(t, ok)
			assert.Equal(t, []dashboard.FactKind{dashboard.FactDeployment}, factKinds(got))
		})
	}
}

// A state GitHub adds later is read as a finished one: dropping a kept answer
// costs one read, keeping a stale one costs a wrong line.
func TestWebhookChange_ADeploymentOfAnUnknownOrMissingState_IsTakenAsFinished(t *testing.T) {
	t.Parallel()

	for _, body := range []string{deploymentStatus("somethingNew"), deploymentStatus(""), `{"action":"created","deployment_status":{},` + deploymentRepo + `}`} {
		got, ok := github.WebhookChange([]byte(body))

		require.True(t, ok)
		assert.Equal(t, []dashboard.FactKind{dashboard.FactDeployment}, factKinds(got))
	}
}

// GitHub puts the workflow run that made the deployment in the same delivery.
func TestWebhookChange_ADeploymentFromAWorkflowRun_IsStillADeploymentDelivery(t *testing.T) {
	t.Parallel()

	body := `{"action":"created","deployment_status":{"state":"failure"},"workflow_run":{"status":"completed","conclusion":"failure","head_sha":"abcdef1","head_branch":"main"},` + deploymentRepo + `}`

	got, ok := github.WebhookChange([]byte(body))

	require.True(t, ok)
	assert.Equal(t, []dashboard.FactKind{dashboard.FactDeployment}, factKinds(got))
}
