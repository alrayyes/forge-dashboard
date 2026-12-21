package api_test

import (
	"log/slog"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A rebuild that runs out of time, like one that can't read the saved
// settings, leaves the old sources running. The save is kept, but the answer
// must not say the new connection is in effect, and the log must say why.
func TestSettingsPut_TheRebuildFails_IsLoggedAndIsNotReportedAsInEffect(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelDebug)
	var built atomic.Int32
	srv, service, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source {
		built.Add(1)

		return nil
	}, false, 0, func(d *api.Deps) {
		// Already past: the rebuild's read can't start, as if it had hung.
		d.DisconnectTimeout = -time.Second
	})
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	service.Ensure(t.Context(), nil)
	require.True(t, service.Running())

	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://ghp_secret.test","githubUsername":"ryan"}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusInternalServerError, resp.StatusCode)
	var body map[string]string
	require.NoError(t, readJSON(resp, &body))
	assert.Equal(t, "settings saved, but the dashboard could not apply them yet; it keeps whatever connection it had", body["error"])
	assert.Zero(t, built.Load(), "sources were built from settings that couldn't be read")
	assert.True(t, service.Running(), "the running sources were stopped")
	assert.Contains(t, logs.String(), "could not rebuild the sources")
	assert.NotContains(t, logs.String(), "ghp_secret")

	// The save itself stayed.
	get := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", sessionCookie)
	defer func() { _ = get.Body.Close() }()
	var got api.SettingsResponse
	require.NoError(t, readJSON(get, &got))
	assert.Equal(t, "https://ghp_secret.test", got.ForgejoURL)
}
