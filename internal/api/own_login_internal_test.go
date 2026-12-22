package api

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestOwnLogin_IsTheSavedForgejoAccountAndEmptyWhereNothingIsLinked(t *testing.T) {
	t.Parallel()
	deps, _ := rebuildFixture(t)
	require.NoError(t, deps.SettingsStore.Set(t.Context(), settings.Credentials{ForgejoURL: "https://saved.test", ForgejoAccount: "octo-owner"}))

	assert.Equal(t, "octo-owner", OwnLogin(t.Context(), deps, dashboard.ForgeForgejo))
	assert.Empty(t, OwnLogin(t.Context(), deps, dashboard.ForgeGitHub), "no GitHub account is linked")
}
