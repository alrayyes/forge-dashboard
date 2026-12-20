package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A forge is connected by signing in, so a client that still sends a pasted
// Forgejo token or installation ID saves neither, and neither is reported.
func TestSettingsPut_PastedForgeCredentials_AreNeitherSavedNorReported(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	status, body := putSettings(t, srv.URL,
		`{"githubToken":"ghp_commands","forgejoUrl":"https://git.example.com","forgejoToken":"pasted","githubAppInstallationId":42}`, cookie)

	require.Equal(t, http.StatusOK, status)
	for _, gone := range []string{"forgejoTokenSet", "githubAppInstallationId"} {
		assert.NotContains(t, body, gone)
	}
	assert.Equal(t, true, body["githubTokenSet"])
	assert.Equal(t, false, body["githubAppInstalled"])
	saved, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Empty(t, saved.GitHubAppInstallationIDs)
}

// The page can't tell a board that reads through an App installation from one
// with nothing to read without being told.
func TestSettingsGet_ASavedInstallation_IsReportedAsInstalled(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 42, AccountLogin: "octocat"}))

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", cookie)
	defer func() { _ = resp.Body.Close() }()
	var body map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))

	assert.Equal(t, true, body["githubAppInstalled"])
}
