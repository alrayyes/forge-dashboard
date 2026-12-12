package api_test

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func putSignIn(t *testing.T, baseURL, forge, body string, session *http.Cookie) int {
	t.Helper()

	resp := doJSON(t, http.MethodPut, baseURL+"/api/v1/connections/"+forge+"/sign-in", body, session)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode
}

func TestConnectionSignIn_OwnerTurnsItOn_IsListed(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0)
	session, _, _ := registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 42)

	require.Equal(t, http.StatusNoContent, putSignIn(t, srv.URL, "github", `{"enabled":true}`, session))

	_, body := getMethods(t, srv.URL)
	assert.Contains(t, body, `"forge":"github"`)
}

func TestConnectionSignIn_OwnerTurnsItOff_IsNoLongerListed(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0)
	session, _, _ := registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 42)
	optIn(t, store, "github")

	require.Equal(t, http.StatusNoContent, putSignIn(t, srv.URL, "github", `{"enabled":false}`, session))

	_, body := getMethods(t, srv.URL)
	assert.JSONEq(t, `{"passkey":true,"registrationOpen":false,"oauth":[]}`, body)
}

func TestConnectionSignIn_WithoutASession_IsRefused(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0)
	registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 42)

	assert.Equal(t, http.StatusUnauthorized, putSignIn(t, srv.URL, "github", `{"enabled":true}`, nil))
}

func TestConnectionSignIn_NotLinked_IsNotFound(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	session, _, _ := registerViaRealCeremony(t, srv)

	assert.Equal(t, http.StatusNotFound, putSignIn(t, srv.URL, "github", `{"enabled":true}`, session))
}

func TestConnectionSignIn_UnknownForge_IsNotFound(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	session, _, _ := registerViaRealCeremony(t, srv)

	assert.Equal(t, http.StatusNotFound, putSignIn(t, srv.URL, "gitlab", `{"enabled":true}`, session))
}

func TestConnectionSignIn_LinkWithNoRecordedAccount_IsConflict(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0)
	session, _, _ := registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 0)

	assert.Equal(t, http.StatusConflict, putSignIn(t, srv.URL, "github", `{"enabled":true}`, session))
}

func TestConnectionSignIn_MissingEnabled_IsBadRequest(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0)
	session, _, _ := registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 42)

	assert.Equal(t, http.StatusBadRequest, putSignIn(t, srv.URL, "github", `{}`, session))
}

func TestConnectionSignIn_AnAPIToken_IsRefusedAndStoresNothing(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0)
	session, _, _ := registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 42)
	token := createTestAPIToken(t, srv.URL, session)

	resp := doWithBearer(t, http.MethodPut, srv.URL+"/api/v1/connections/github/sign-in", `{"enabled":true}`, token)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusForbidden, resp.StatusCode, "a token is not a browser session")

	on, err := store.SignInEnabled(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, on)
}

// forgeSessionWithoutAPasskey signs in through GitHub, then removes every
// passkey while the session lives: the state the guard exists for.
func forgeSessionWithoutAPasskey(t *testing.T, c *ghConnFixture) *http.Cookie {
	t.Helper()

	session := cookieNamed(beginGitHubLogin(t, c, `{}`).finish(t), "forge_dashboard_session")
	require.NotNil(t, session, "a forge sign-in session")
	_, err := c.db.ExecContext(t.Context(), `UPDATE users SET credentials_json = '[]'`)
	require.NoError(t, err)

	return session
}

func TestConnectionSignIn_LastForgeWithNoPasskey_IsRefused(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	session := forgeSessionWithoutAPasskey(t, c)

	assert.Equal(t, http.StatusConflict, putSignIn(t, c.srv.URL, "github", `{"enabled":false}`, session))
}

func TestConnectionSignIn_LastForgeWithNoPasskey_StaysOnWhenRefused(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	session := forgeSessionWithoutAPasskey(t, c)

	putSignIn(t, c.srv.URL, "github", `{"enabled":false}`, session)

	on, err := c.store.SignInEnabled(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, on)
}

func TestConnectionSignIn_AnotherForgeIsOn_TurnsOffWithNoPasskey(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	linkForge(t, c.store, "forgejo", 7)
	optIn(t, c.store, "forgejo")
	session := forgeSessionWithoutAPasskey(t, c)

	assert.Equal(t, http.StatusNoContent, putSignIn(t, c.srv.URL, "github", `{"enabled":false}`, session))
}

func TestConnectionSignIn_TurningOnWithNoPasskey_IsAllowed(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	linkForge(t, c.store, "forgejo", 7)
	session := forgeSessionWithoutAPasskey(t, c)

	assert.Equal(t, http.StatusNoContent, putSignIn(t, c.srv.URL, "forgejo", `{"enabled":true}`, session))
}

func TestConnectionSignIn_SettingsReportTheOptInPerForge(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0)
	session, _, _ := registerViaRealCeremony(t, srv)
	linkForge(t, store, "github", 42)
	linkForge(t, store, "forgejo", 7)

	before := getSettings(t, srv.URL, session)
	assert.False(t, before.GitHubSignInEnabled, "off for a new link")
	assert.False(t, before.ForgejoSignInEnabled, "off for a new link")

	require.Equal(t, http.StatusNoContent, putSignIn(t, srv.URL, "github", `{"enabled":true}`, session))

	after := getSettings(t, srv.URL, session)
	assert.True(t, after.GitHubSignInEnabled)
	assert.False(t, after.ForgejoSignInEnabled)

	status, _, summary := getSettingsSummary(t, srv.URL, session)
	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, true, summary["githubSignInEnabled"])
	assert.NotContains(t, summary, "forgejoSignInEnabled")
}
