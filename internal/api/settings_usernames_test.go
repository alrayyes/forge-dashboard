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

// A forge is connected by signing in, so a client that still sends a username
// saves none, and none is reported.
func TestSettingsPut_Usernames_AreNeitherSavedNorReported(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	status, body := putSettings(t, srv.URL,
		`{"githubUsername":"octocat","forgejoUrl":"https://git.example.com","forgejoUsername":"forgejo-user"}`, cookie)

	require.Equal(t, http.StatusOK, status)
	for _, gone := range []string{"githubUsername", "forgejoUsername"} {
		assert.NotContains(t, body, gone)
	}
	saved, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Empty(t, saved.ForgejoAccount)
}

// The page names the account a Forgejo link signed in as, and only while one
// is linked.
func TestSettingsGet_AForgejoAccountNameWithNoLink_IsNotReported(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.Set(t.Context(), settingspkg.Credentials{ForgejoURL: "https://git.example.com", ForgejoAccount: "forgejo-user"}))

	// The summary is what the MCP get_settings tool answers with too.
	for _, path := range []string{"/api/v1/settings", "/api/v1/settings/summary"} {
		resp := doJSON(t, http.MethodGet, srv.URL+path, "", cookie)
		var body map[string]any
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
		_ = resp.Body.Close()

		require.Equal(t, http.StatusOK, resp.StatusCode, path)
		assert.Empty(t, body["forgejoLogin"], path)
	}
}
