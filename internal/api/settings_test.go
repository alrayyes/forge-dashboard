package api_test

import (
	"context"
	"database/sql"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	authpkg "github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

func doJSON(tb testing.TB, method, url, body string, cookie *http.Cookie) *http.Response {
	tb.Helper()
	req, err := http.NewRequest(method, url, strings.NewReader(body))
	require.NoError(tb, err)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(tb).Do(req)
	require.NoError(tb, err)

	return resp
}

func TestSettingsGet_RequiresASession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	resp, err := testClient(t).Get(srv.URL + "/api/v1/settings")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestSettingsGet_NothingSavedYet_ReturnsAllUnset(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", sessionCookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var got api.SettingsResponse
	require.NoError(t, readJSON(resp, &got))
	assert.False(t, got.GitHubTokenSet)
	assert.False(t, got.ForgejoTokenSet)
	assert.Empty(t, got.GitHubUsername)
}

func TestSettingsPut_ThenGet_RoundTripsNonSecretFieldsAndNeverReturnsTheToken(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings",
		`{"githubToken":"ghp_secret","githubUsername":"ryan","forgejoUrl":"https://git.example.com","forgejoToken":"fj_secret","forgejoUsername":"ryan"}`,
		sessionCookie)
	defer func() { _ = putResp.Body.Close() }()
	require.Equal(t, http.StatusOK, putResp.StatusCode)

	body, err := io.ReadAll(putResp.Body)
	require.NoError(t, err)
	assert.NotContains(t, string(body), "ghp_secret", "the response to a settings save must never echo the token back")
	assert.NotContains(t, string(body), "fj_secret")

	getResp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", sessionCookie)
	defer func() { _ = getResp.Body.Close() }()

	var got api.SettingsResponse
	require.NoError(t, readJSON(getResp, &got))
	assert.True(t, got.GitHubTokenSet)
	assert.Equal(t, "ryan", got.GitHubUsername)
	assert.Equal(t, "https://git.example.com", got.ForgejoURL)
	assert.True(t, got.ForgejoTokenSet)
}

func TestThemeGet_NothingSavedYet_ReturnsEmptyMeaningSystem(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings/theme", "", sessionCookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var got api.ThemeResponse
	require.NoError(t, readJSON(resp, &got))
	assert.Empty(t, got.Theme)
}

// This endpoint exists specifically so a page that only needs the theme
// doesn't also provision webhook credentials as a side effect.
func TestThemeGet_DoesNotProvisionWebhookCredentialsOrAffectDashboardStream(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings/theme", "", sessionCookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	streamReq, err := http.NewRequest(http.MethodGet, srv.URL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	streamReq.AddCookie(sessionCookie)
	streamResp, err := testClient(t).Do(streamReq)
	require.NoError(t, err)
	defer func() { _ = streamResp.Body.Close() }()

	assert.Equal(t, http.StatusNotFound, streamResp.StatusCode)
}

// Theme has its own dedicated PUT /api/v1/settings/theme (handleThemePut) —
// the main settings PUT doesn't accept it at all, so a plain settings
// save can't reset it back to "" the way it would if Theme were just
// another field in settingsPutRequest with no explicit carry-over.
func TestSettingsPut_DoesNotAcceptOrDisturbTheme(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	_ = doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings/theme", `{"theme":"dark"}`, sessionCookie).Body.Close()

	putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubUsername":"ryan","theme":"light"}`, sessionCookie)
	defer func() { _ = putResp.Body.Close() }()
	require.Equal(t, http.StatusOK, putResp.StatusCode)

	var got api.SettingsResponse
	require.NoError(t, readJSON(putResp, &got))
	assert.Equal(t, "dark", got.Theme, "the main settings PUT must not be able to change theme")
}

func TestThemePut_ThenGet_RoundTrips(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings/theme", `{"theme":"dark"}`, sessionCookie)
	defer func() { _ = putResp.Body.Close() }()
	require.Equal(t, http.StatusOK, putResp.StatusCode)

	var putBody api.ThemeResponse
	require.NoError(t, readJSON(putResp, &putBody))
	assert.Equal(t, "dark", putBody.Theme)

	getResp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings/theme", "", sessionCookie)
	defer func() { _ = getResp.Body.Close() }()

	var got api.ThemeResponse
	require.NoError(t, readJSON(getResp, &got))
	assert.Equal(t, "dark", got.Theme)
}

func TestThemePut_EmptyString_MeansSystemAndIsAccepted(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	_ = doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings/theme", `{"theme":"dark"}`, sessionCookie).Body.Close()

	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings/theme", `{"theme":""}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var got api.ThemeResponse
	require.NoError(t, readJSON(resp, &got))
	assert.Empty(t, got.Theme)
}

func TestThemePut_InvalidValue_Rejected(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings/theme", `{"theme":"purple"}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestThemePut_DoesNotDisturbOtherSettings(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	_ = doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings",
		`{"githubUsername":"ryan","renovateRebaseLabel":"retry"}`,
		sessionCookie).Body.Close()

	putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings/theme", `{"theme":"light"}`, sessionCookie)
	defer func() { _ = putResp.Body.Close() }()
	require.Equal(t, http.StatusOK, putResp.StatusCode)

	getResp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", sessionCookie)
	defer func() { _ = getResp.Body.Close() }()

	var got api.SettingsResponse
	require.NoError(t, readJSON(getResp, &got))
	assert.Equal(t, "ryan", got.GitHubUsername)
	assert.Equal(t, "retry", got.RenovateRebaseLabel)
	assert.Equal(t, "light", got.Theme)
}

func TestSettingsPut_ThenGet_RoundTripsRenovateRebaseLabel(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings",
		`{"renovateRebaseLabel":"retry"}`,
		sessionCookie)
	defer func() { _ = putResp.Body.Close() }()
	require.Equal(t, http.StatusOK, putResp.StatusCode)

	getResp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", sessionCookie)
	defer func() { _ = getResp.Body.Close() }()

	var got api.SettingsResponse
	require.NoError(t, readJSON(getResp, &got))
	assert.Equal(t, "retry", got.RenovateRebaseLabel)
}

func TestSettingsPut_ThenGet_RoundTripsRenovateAuthors(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings",
		`{"renovateAuthors":["mend-bot"," other "]}`,
		sessionCookie)
	defer func() { _ = putResp.Body.Close() }()
	require.Equal(t, http.StatusOK, putResp.StatusCode)

	getResp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", sessionCookie)
	defer func() { _ = getResp.Body.Close() }()

	var got api.SettingsResponse
	require.NoError(t, readJSON(getResp, &got))
	assert.Equal(t, []string{"mend-bot", "other"}, got.RenovateAuthors, "trimmed")
}

// The Settings page has no input for the logins and leaves them out of a save.
func TestSettingsPut_OmittedRenovateAuthorsKeepTheSavedOnes(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"renovateAuthors":["mend-bot"]}`, cookie)
	require.Equal(t, http.StatusOK, status)

	status, saved := putSettings(t, srv.URL, `{"githubUsername":"octocat"}`, cookie)
	require.Equal(t, http.StatusOK, status)

	assert.Equal(t, []any{"mend-bot"}, saved["renovateAuthors"])
	assert.Equal(t, []string{"mend-bot"}, getSettings(t, srv.URL, cookie).RenovateAuthors)
}

func TestSettingsPut_AnEmptyRenovateAuthorListClearsTheSavedOnes(t *testing.T) {
	t.Parallel()

	for name, body := range map[string]string{
		"no entries":  `{"renovateAuthors":[]}`,
		"only blanks": `{"renovateAuthors":["  "]}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srv := newTestServer(t)
			cookie, _, _ := registerViaRealCeremony(t, srv)
			status, _ := putSettings(t, srv.URL, `{"renovateAuthors":["mend-bot"]}`, cookie)
			require.Equal(t, http.StatusOK, status)

			status, _ = putSettings(t, srv.URL, body, cookie)
			require.Equal(t, http.StatusOK, status)

			assert.Empty(t, getSettings(t, srv.URL, cookie).RenovateAuthors)
		})
	}
}

func TestSettingsPut_RejectsAMalformedRenovateAuthorList(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	for name, body := range map[string]string{
		"a comma inside a login": `{"renovateAuthors":["a,b"]}`,
		"too many logins":        `{"renovateAuthors":["1","2","3","4","5","6","7","8","9","10","11","12","13","14","15","16","17","18","19","20","21"]}`,
	} {
		resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", body, sessionCookie)
		_ = resp.Body.Close()
		assert.Equal(t, http.StatusBadRequest, resp.StatusCode, name)
	}
}

func TestSettingsGet_RenovateAuthorsDefaultToAnEmptyList(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	getResp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", sessionCookie)
	defer func() { _ = getResp.Body.Close() }()

	var got api.SettingsResponse
	require.NoError(t, readJSON(getResp, &got))
	assert.NotNil(t, got.RenovateAuthors, "[] on the wire, not null")
	assert.Empty(t, got.RenovateAuthors)
}

func TestSettingsGet_NeverCarriesTheWebhookTokenOrSecret(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", sessionCookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var got map[string]any
	require.NoError(t, readJSON(resp, &got))

	assert.NotContains(t, got, "webhookToken")
	assert.NotContains(t, got, "webhookSecret")
}

func TestSettingsGet_FirstVisit_StillGeneratesWebhookCredentialsInTheStore(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	getSettings(t, srv.URL, sessionCookie)

	token, secret := storedWebhookCredentials(t, srv.URL)

	assert.NotEmpty(t, token)
	assert.NotEmpty(t, secret)
	assert.NotEqual(t, token, secret)
}

func TestSettingsGet_SecondVisit_KeepsTheSameWebhookCredentials(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	getSettings(t, srv.URL, sessionCookie)
	firstToken, firstSecret := storedWebhookCredentials(t, srv.URL)

	getSettings(t, srv.URL, sessionCookie)
	secondToken, secondSecret := storedWebhookCredentials(t, srv.URL)

	assert.Equal(t, firstToken, secondToken)
	assert.Equal(t, firstSecret, secondSecret)
}

func TestSettingsPut_DoesNotDisturbAlreadyGeneratedWebhookCredentials(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	getSettings(t, srv.URL, sessionCookie)
	beforeToken, beforeSecret := storedWebhookCredentials(t, srv.URL)

	putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubUsername":"ryan"}`, sessionCookie)
	defer func() { _ = putResp.Body.Close() }()
	require.Equal(t, http.StatusOK, putResp.StatusCode)

	afterToken, afterSecret := storedWebhookCredentials(t, srv.URL)
	assert.Equal(t, beforeToken, afterToken)
	assert.Equal(t, beforeSecret, afterSecret)
}

// newTestServerWithGitHubAppConfigured is newTestServer with
// Deps.GitHubAppConfigured set — for the #620 tests that need a server
// where a saved githubAppInstallationId is actually allowed to work.
func newTestServerWithGitHubAppConfigured(t *testing.T) *httptest.Server {
	t.Helper()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "app.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	authStore := authpkg.NewStore(db)
	require.NoError(t, authStore.Init(t.Context()))

	wa, err := webauthn.New(&webauthn.Config{
		RPID:          testRPID,
		RPDisplayName: "Forge Board Test",
		RPOrigins:     []string{testOrigin},
	})
	require.NoError(t, err)
	authService := authpkg.NewService(wa, authStore)

	cipher, err := settingspkg.NewCipher(testEncryptionKey(t))
	require.NoError(t, err)
	settingsStore := settingspkg.NewStore(db, cipher)
	require.NoError(t, settingsStore.Init(t.Context()))

	service := dashboard.NewService(testRefreshInterval)
	t.Cleanup(service.Stop)

	appCtx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	mux := api.NewMux(api.Deps{
		Version:             testVersion,
		AuthService:         authService,
		AuthStore:           authStore,
		SettingsStore:       settingsStore,
		Service:             service,
		BuildSources:        noSources,
		AppContext:          appCtx,
		GitHubAppConfigured: true,
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func TestSettingsGet_ReportsGitHubAppConfigured_WhenServerHasNoneConfigured(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	var got api.SettingsResponse
	require.NoError(t, readJSON(resp, &got))
	assert.False(t, got.GitHubAppConfigured)
}

func TestSettingsGet_ReportsGitHubAppConfigured_WhenServerHasOneConfigured(t *testing.T) {
	t.Parallel()

	srv := newTestServerWithGitHubAppConfigured(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	var got api.SettingsResponse
	require.NoError(t, readJSON(resp, &got))
	assert.True(t, got.GitHubAppConfigured)
}

func TestSettingsPut_GitHubAppInstallationIdWithoutServerAppConfigured_Rejected(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubAppInstallationId":42}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestSettingsPut_GitHubAppInstallationIdWithServerAppConfigured_Accepted(t *testing.T) {
	t.Parallel()

	srv := newTestServerWithGitHubAppConfigured(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubAppInstallationId":42}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
}

func TestSettingsPut_GitHubAppInstallationIdWithServerAppConfigured_RoundTrips(t *testing.T) {
	t.Parallel()

	srv := newTestServerWithGitHubAppConfigured(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubAppInstallationId":42}`, sessionCookie)
	_ = putResp.Body.Close()
	require.Equal(t, http.StatusOK, putResp.StatusCode)

	getResp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/settings", "", sessionCookie)
	defer func() { _ = getResp.Body.Close() }()

	var got api.SettingsResponse
	require.NoError(t, readJSON(getResp, &got))
	assert.EqualValues(t, 42, got.GitHubAppInstallationID)
}

func TestSettingsPut_NegativeGitHubAppInstallationId_Rejected(t *testing.T) {
	t.Parallel()

	srv := newTestServerWithGitHubAppConfigured(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubAppInstallationId":-1}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestSettingsPut_ForgejoTokenWithoutURL_Rejected(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoToken":"fj_secret"}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestSettingsPut_ForgejoUsernameWithoutURL_Rejected(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUsername":"ryan"}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestSettingsPut_ForgejoURLAlongsideTokenOrUsername_Accepted(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings",
		`{"forgejoUrl":"https://git.example.com","forgejoUsername":"ryan"}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
}

func TestSettingsPut_ClearingForgejoURLWhileATokenIsAlreadySaved_Rejected(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	first := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings",
		`{"forgejoUrl":"https://git.example.com","forgejoToken":"fj_secret"}`, sessionCookie)
	_ = first.Body.Close()
	require.Equal(t, http.StatusOK, first.StatusCode)

	// The token field is blank here too, but that means "keep the saved
	// token" (see settingsPutRequest's doc comment) — so this still leaves
	// a Forgejo token on file with no URL to use it against, and should be
	// refused the same as never having set a URL at all.
	second := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":""}`, sessionCookie)
	defer func() { _ = second.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, second.StatusCode)
}

func TestSettingsPut_BlankTokenField_KeepsThePreviouslySavedToken(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	first := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubToken":"ghp_original","githubUsername":"ryan"}`, sessionCookie)
	_ = first.Body.Close()
	require.Equal(t, http.StatusOK, first.StatusCode)

	// A second save that only changes the username, with the token field
	// left blank — the real Settings page never re-sends a token it
	// can't show the user in the first place.
	second := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubUsername":"ryan-renamed"}`, sessionCookie)
	defer func() { _ = second.Body.Close() }()
	require.Equal(t, http.StatusOK, second.StatusCode)

	var got api.SettingsResponse
	require.NoError(t, readJSON(second, &got))
	assert.True(t, got.GitHubTokenSet, "the token saved in the first request should survive a second request that didn't resend it")
	assert.Equal(t, "ryan-renamed", got.GitHubUsername)
}

// A rejected settings save names the field it is about (#810), so a client
// can mark that input without parsing the message.
func TestSettingsPut_Rejections_NameTheField(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		body  string
		field string
	}{
		{"a Forgejo token with no URL", `{"forgejoToken":"fj_secret"}`, "forgejoUrl"},
		{"a Forgejo username with no URL", `{"forgejoUsername":"ryan"}`, "forgejoUrl"},
		{"a negative installation ID", `{"githubAppInstallationId":-1}`, "githubAppInstallationId"},
		{"an installation ID on a server with no GitHub App", `{"githubAppInstallationId":123}`, "githubAppInstallationId"},
		{"an installation ID that isn't a number", `{"githubAppInstallationId":"abc"}`, "githubAppInstallationId"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			srv := newTestServer(t)
			sessionCookie, _, _ := registerViaRealCeremony(t, srv)

			resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", tc.body, sessionCookie)
			defer func() { _ = resp.Body.Close() }()

			require.Equal(t, http.StatusBadRequest, resp.StatusCode)
			var body map[string]string
			require.NoError(t, readJSON(resp, &body))
			assert.Equal(t, tc.field, body["field"])
			assert.NotEmpty(t, body["error"])
		})
	}
}

// The message for a value of the wrong type is plain words, not a Go type
// name (#810).
func TestSettingsPut_WrongTypeMessageIsPlainWords(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubAppInstallationId":"abc"}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	var body map[string]string
	require.NoError(t, readJSON(resp, &body))
	assert.Equal(t, "githubAppInstallationId must be a whole number", body["error"])
}

// putSettings sends body to PUT /api/v1/settings and answers the status and the
// decoded body.
func putSettings(t *testing.T, srvURL, body string, cookie *http.Cookie) (int, map[string]any) {
	t.Helper()

	resp := doJSON(t, http.MethodPut, srvURL+"/api/v1/settings", body, cookie)
	defer func() { _ = resp.Body.Close() }()
	var got map[string]any
	require.NoError(t, readJSON(resp, &got))

	return resp.StatusCode, got
}

func getSettings(t *testing.T, srvURL string, cookie *http.Cookie) api.SettingsResponse {
	t.Helper()

	resp := doJSON(t, http.MethodGet, srvURL+"/api/v1/settings", "", cookie)
	defer func() { _ = resp.Body.Close() }()
	var got api.SettingsResponse
	require.NoError(t, readJSON(resp, &got))

	return got
}

func TestSettingsPut_ThenGet_RoundTripsTheIssueHidingSettings(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	status, _ := putSettings(t, srv.URL, `{"hideDependencyDashboard":true,"ignoredTitles":["^Weekly report","(?i)stale"]}`, cookie)
	require.Equal(t, http.StatusOK, status)

	got := getSettings(t, srv.URL, cookie)
	assert.True(t, got.HideDependencyDashboard)
	assert.Equal(t, []string{"^Weekly report", "(?i)stale"}, got.IgnoredTitles)
}

func TestSettingsPut_OmittedIssueHidingSettingsClearThem(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"hideDependencyDashboard":true,"ignoredTitles":["x"]}`, cookie)
	require.Equal(t, http.StatusOK, status)

	status, _ = putSettings(t, srv.URL, `{}`, cookie)
	require.Equal(t, http.StatusOK, status)

	got := getSettings(t, srv.URL, cookie)
	assert.False(t, got.HideDependencyDashboard)
	assert.NotNil(t, got.IgnoredTitles, "[] on the wire, not null")
	assert.Empty(t, got.IgnoredTitles)
}

func TestSettingsPut_IgnoredTitles_AreTrimmedAndBlanksAndRepeatsDropped(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	status, _ := putSettings(t, srv.URL, `{"ignoredTitles":["  ^Weekly  ","","   ","^weekly","Other"]}`, cookie)
	require.Equal(t, http.StatusOK, status)

	assert.Equal(t, []string{"^Weekly", "Other"}, getSettings(t, srv.URL, cookie).IgnoredTitles)
}

func TestSettingsPut_IgnoredTitles_RejectsABadListNamingTheEntry(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	twentyOne := `"1","2","3","4","5","6","7","8","9","10","11","12","13","14","15","16","17","18","19","20","21"`

	for name, c := range map[string]struct{ body, message string }{
		"an unclosed group":       {`{"ignoredTitles":["fine","("]}`, `ignoredTitles entry 2 ("("): missing closing )`},
		"an unopened group":       {`{"ignoredTitles":["a)"]}`, `ignoredTitles entry 1 ("a)"): unexpected )`},
		"a lookahead":             {`{"ignoredTitles":["a(?=b)"]}`, `ignoredTitles entry 1 ("a(?=b)"): lookahead is not supported`},
		"a backreference":         {`{"ignoredTitles":["(a)\\1"]}`, `ignoredTitles entry 1 ("(a)\\1"): backreferences are not supported`},
		"a lookbehind":            {`{"ignoredTitles":["(?<=a)b"]}`, `ignoredTitles entry 1 ("(?<=a)b"): lookbehind is not supported`},
		"a negative lookbehind":   {`{"ignoredTitles":["(?<!a)b"]}`, `ignoredTitles entry 1 ("(?<!a)b"): lookbehind is not supported`},
		"a negative lookahead":    {`{"ignoredTitles":["a(?!b)"]}`, `ignoredTitles entry 1 ("a(?!b)"): lookahead is not supported`},
		"an unterminated flag":    {`{"ignoredTitles":["(?i"]}`, `ignoredTitles entry 1 ("(?i"): invalid or unsupported (?...) group`},
		"anything":                {`{"ignoredTitles":["ok",".*"]}`, `ignoredTitles entry 2 (".*"): matches every title, so it would hide all issues`},
		"only an anchor":          {`{"ignoredTitles":["^"]}`, `ignoredTitles entry 1 ("^"): matches every title, so it would hide all issues`},
		"an end anchor":           {`{"ignoredTitles":["$"]}`, `ignoredTitles entry 1 ("$"): matches every title, so it would hide all issues`},
		"an optional repeat":      {`{"ignoredTitles":["x*"]}`, `ignoredTitles entry 1 ("x*"): matches every title, so it would hide all issues`},
		"an empty group":          {`{"ignoredTitles":["(?:)"]}`, `ignoredTitles entry 1 ("(?:)"): matches every title, so it would hide all issues`},
		"an entry over 200 chars": {`{"ignoredTitles":["` + strings.Repeat("a", 201) + `"]}`, `ignoredTitles entry 1 is longer than 200 characters`},
		"more than 20 entries":    {`{"ignoredTitles":[` + twentyOne + `]}`, `ignoredTitles lists more than 20 entries`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			status, body := putSettings(t, srv.URL, c.body, cookie)
			assert.Equal(t, http.StatusBadRequest, status)
			assert.Equal(t, c.message, body["error"])
			assert.Equal(t, "ignoredTitles", body["field"])
		})
	}
}

func TestSettingsPut_IgnoredTitles_ExactlyTheLimitsAreAccepted(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	var entries []string
	for i := range 20 {
		entries = append(entries, `"`+strings.Repeat("a", 190)+strconv.Itoa(i+10)+`"`)
	}

	status, _ := putSettings(t, srv.URL, `{"ignoredTitles":[`+strings.Join(entries, ",")+`]}`, cookie)

	assert.Equal(t, http.StatusOK, status)
}

func TestSettingsPut_AnInvalidPatternSavesNothing(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"githubUsername":"ryan","hideDependencyDashboard":true,"ignoredTitles":["keep"]}`, cookie)
	require.Equal(t, http.StatusOK, status)

	status, _ = putSettings(t, srv.URL, `{"githubUsername":"changed","hideDependencyDashboard":false,"ignoredTitles":["ok","("]}`, cookie)
	require.Equal(t, http.StatusBadRequest, status)

	got := getSettings(t, srv.URL, cookie)
	assert.Equal(t, []string{"keep"}, got.IgnoredTitles, "the list as it was")
	assert.True(t, got.HideDependencyDashboard, "the checkbox as it was")
	assert.Equal(t, "ryan", got.GitHubUsername, "nothing else changed either")
}
