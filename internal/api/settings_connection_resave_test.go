package api_test

import (
	"net/http"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A new installation token is how a permission accepted on GitHub is picked up,
// and building the sources again is what gets one. So saving the connection
// again does that, while a save of preferences alone leaves the fetches be.
func TestSettingsPut_WithAnInstallation_RebuildsOnAnUnchangedConnectionSave(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		body     string
		app      bool
		rebuilds bool
	}{
		"username":     {`{"forgejoUsername":""}`, true, true},
		"installation": {`{"previousGithubAppInstallationId":100,"githubAppInstallationId":100}`, true, true},
		"token":        {`{"githubToken":""}`, true, false},
		"preferences":  {`{"hideDependencyDashboard":true}`, true, false},
		"nothing":      {`{}`, true, false},
		"no App":       {`{"forgejoUsername":""}`, false, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newGHConnFixture(t, true, func(d *api.Deps) { d.GitHubAppConfigured = tc.app })
			c.signIn(t, "settings")
			c.built.Store(nil)

			status, _ := putSettings(t, c.srv.URL, tc.body, c.cookie)
			require.Equal(t, http.StatusOK, status)

			assert.Equal(t, tc.rebuilds, c.built.Load() != nil)
		})
	}
}

// With no installation there is no token to renew.
func TestSettingsPut_WithAnAppButNoInstallation_KeepsTheSourcesOnTheSameSave(t *testing.T) {
	t.Parallel()

	srvURL, cookie, built := buildCounter(t, func(d *api.Deps) { d.GitHubAppConfigured = true })
	status, _ := putSettings(t, srvURL, everySetting, cookie)
	require.Equal(t, http.StatusOK, status)
	built.Store(0)

	status, _ = putSettings(t, srvURL, everySetting, cookie)
	require.Equal(t, http.StatusOK, status)

	assert.Zero(t, built.Load())
}

// The webhook path is part of a built source, so a save that comes before
// anything has read the settings still needs a token to build it from.
func TestSettingsPut_BeforeAnyRead_BuildsTheSourcesWithAWebhookToken(t *testing.T) {
	t.Parallel()

	var built atomic.Pointer[settingspkg.Credentials]
	srv, _, _, store := newTestServerWithSettingsStore(t, func(c settingspkg.Credentials) []dashboard.Source {
		built.Store(&c)

		return nil
	}, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	built.Store(nil)

	status, _ := putSettings(t, srv.URL, `{"githubToken":"ghp_one"}`, cookie)
	require.Equal(t, http.StatusOK, status)

	token, _, err := store.EnsureWebhookCredentials(t.Context())
	require.NoError(t, err)
	got := built.Load()
	require.NotNil(t, got)
	assert.Equal(t, token, got.WebhookToken)
}
