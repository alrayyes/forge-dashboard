package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWebhookChange_SecretScanningAlert(t *testing.T) {
	t.Parallel()

	for _, action := range []string{"created", "publicly_leaked", "reopened", "resolved", "validated"} {
		body := `{"action":"` + action + `","alert":{"number":4,"secret_type":"github_personal_access_token"},"repository":{"full_name":"o/r","default_branch":"main"}}`

		got, ok := github.WebhookChange([]byte(body))

		require.True(t, ok, action)
		assert.Equal(t, []dashboard.Fact{{Kind: dashboard.FactSecretAlert, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 4}}, got.Facts, action)
	}
}

func TestWebhookChange_SecretScanningAlertAssigneesShowNowhere(t *testing.T) {
	t.Parallel()

	for _, action := range []string{"assigned", "unassigned"} {
		got, ok := github.WebhookChange([]byte(`{"action":"` + action + `","alert":{"number":4,"secret_type":"x"},"repository":{"full_name":"o/r"}}`))

		require.True(t, ok, action)
		assert.Empty(t, got.Facts, action)
	}
}
