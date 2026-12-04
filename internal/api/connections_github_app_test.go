package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const appURL = "/api/v1/connections/github/app"

// serverApp configures the app the server's GITHUB_APP_* variables describe.
func serverApp(d *api.Deps) {
	d.GitHubAppConfigured = true
	d.GitHubAppID = 111
	d.GitHubAppClientID = "Iv1.server"
	d.GitHubAppSlug = "server-app"
}

func savedApp() settingspkg.GitHubApp {
	return settingspkg.GitHubApp{ //nolint:gosec // fake values the test looks for in the answer
		ID: 222, ClientID: "Iv1.saved", Slug: "saved-app", Name: "Saved app", Owner: "octo",
		ClientSecret: "CLIENT-SECRET-VALUE", PrivateKeyPEM: "PRIVATE-KEY-VALUE", WebhookSecret: "WEBHOOK-SECRET-VALUE",
	}
}

func getApp(t *testing.T, srv string, cookie *http.Cookie) (api.GitHubAppStatus, string) {
	t.Helper()

	resp := doJSON(t, http.MethodGet, srv+appURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	raw := readAll(t, resp)

	var got api.GitHubAppStatus
	require.NoError(t, json.Unmarshal([]byte(raw), &got))

	return got, raw
}

func TestGitHubApp_NeedsTheOwnersSession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	token := createTestAPIToken(t, srv.URL, cookie)

	for _, method := range []string{http.MethodGet, http.MethodDelete} {
		resp := doJSON(t, method, srv.URL+appURL, "", nil)
		_ = resp.Body.Close()
		assert.Equal(t, http.StatusUnauthorized, resp.StatusCode, method+" with no session")

		resp = doWithBearer(t, method, srv.URL+appURL, "", token)
		_ = resp.Body.Close()
		assert.Equal(t, http.StatusForbidden, resp.StatusCode, method+" with an API token")
	}
}

func TestGitHubApp_NoAppAnywhere_ReportsNone(t *testing.T) {
	t.Parallel()

	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, withOrigin(testOrigin))
	cookie, _, _ := registerViaRealCeremony(t, srv)

	got, _ := getApp(t, srv.URL, cookie)

	assert.Nil(t, got.App)
	assert.True(t, got.CanSave)
	assert.False(t, got.PublicAddress, "the test origin is localhost")
	assert.Equal(t, testOrigin+"/api/v1/connections/github/callback", got.Urls.Callback)
	assert.Equal(t, testOrigin+"/api/v1/connections/github/installed", got.Urls.Setup)
	assert.Equal(t, testOrigin, got.Urls.Homepage)
}

func TestGitHubApp_OnlyServerVariables_ReportsServerWithNoSecret(t *testing.T) {
	t.Parallel()

	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, serverApp)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	got, _ := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	assert.Equal(t, "server", got.App.Source)
	require.NotNil(t, got.App.AppID)
	assert.EqualValues(t, 111, *got.App.AppID)
	assert.Equal(t, "Iv1.server", got.App.ClientID)
	assert.Equal(t, "server-app", got.App.Slug)
	assert.Equal(t, "https://github.com/apps/server-app", got.App.SettingsURL)
	assert.Nil(t, got.App.Fallback, "a server app has nothing to fall back to")
	assert.Equal(t, "unmanaged", got.App.Webhook)
	assert.Nil(t, got.App.MissingPermissions, "not checked is null, never an empty list")
}

func TestGitHubApp_SavedWinsOverServer_AndNamesTheDefault(t *testing.T) {
	t.Parallel()

	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, serverApp)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))

	got, raw := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	assert.Equal(t, "saved", got.App.Source)
	assert.Equal(t, "Iv1.saved", got.App.ClientID)
	assert.Equal(t, "Saved app", got.App.Name)
	assert.Equal(t, "octo", got.App.Owner)
	require.NotNil(t, got.App.Fallback)
	assert.EqualValues(t, 111, *got.App.Fallback.AppID)

	for _, secret := range []string{"CLIENT-SECRET-VALUE", "PRIVATE-KEY-VALUE", "WEBHOOK-SECRET-VALUE"} {
		assert.NotContains(t, raw, secret)
	}
}

func TestGitHubApp_SavedWithNoServerApp_HasNoFallback(t *testing.T) {
	t.Parallel()

	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))

	got, _ := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	assert.Nil(t, got.App.Fallback)
}

func TestGitHubApp_Delete_ServerAppAppliesAgain(t *testing.T) {
	t.Parallel()

	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, serverApp)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))

	resp := doJSON(t, http.MethodDelete, srv.URL+appURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var change api.GitHubAppChange
	require.NoError(t, readJSON(resp, &change))
	require.NotNil(t, change.Status.App)
	assert.Equal(t, "server", change.Status.App.Source)
	assert.False(t, change.SignInRemoved)
	assert.Nil(t, change.Revoked)

	_, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, found)
}

func TestGitHubApp_Delete_WithNothingSaved_ChangesNothing(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodDelete, srv.URL+appURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var change api.GitHubAppChange
	require.NoError(t, readJSON(resp, &change))
	assert.Nil(t, change.Status.App)
}

func withOrigin(origin string) func(*api.Deps) {
	return func(d *api.Deps) { d.PublicOrigin = origin }
}

func TestGitHubApp_PublicAddress_OnlyForAnAddressGitHubCanReach(t *testing.T) {
	t.Parallel()

	for origin, want := range map[string]bool{
		"https://board.example.com": true,
		"http://localhost:8080":     false,
		"http://127.0.0.1":          false,
		"http://192.168.1.20":       false,
		"http://10.0.0.5:8080":      false,
		"http://board":              false,
		"http://board.local":        false,
		"http://8.8.8.8":            true,
		"":                          false,
	} {
		srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, withOrigin(origin))
		cookie, _, _ := registerViaRealCeremony(t, srv)

		got, _ := getApp(t, srv.URL, cookie)

		assert.Equal(t, want, got.PublicAddress, origin)
	}
}
