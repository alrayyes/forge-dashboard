package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// forgeSession signs in through the fake GitHub account and returns the
// session cookie that sign-in issued.
func forgeSession(t *testing.T, c *ghConnFixture) *http.Cookie {
	t.Helper()

	cookie := cookieNamed(beginGitHubLogin(t, c, `{}`).finish(t), "forge_dashboard_session")
	require.NotNil(t, cookie)

	return cookie
}

// expectPasskeyRequired sends the request as a forge session and wants the 403.
func expectPasskeyRequired(t *testing.T, c *ghConnFixture, method, path, reqBody string) {
	t.Helper()

	resp := doJSON(t, method, c.srv.URL+path, reqBody, forgeSession(t, c))
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusForbidden, resp.StatusCode)
	var body map[string]string
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
	assert.Equal(t, "passkey_required", body["code"])
}

func TestSessionKind_ForgeSession_CannotStartAddingAPasskey(t *testing.T) {
	t.Parallel()
	c := signInReady(t)

	expectPasskeyRequired(t, c, http.MethodPost, "/api/v1/auth/credentials/begin", "")
}

func TestSessionKind_ForgeSession_CannotFinishAddingAPasskey(t *testing.T) {
	t.Parallel()
	c := signInReady(t)

	expectPasskeyRequired(t, c, http.MethodPost, "/api/v1/auth/credentials/finish?label=x", "{}")
}

func TestSessionKind_ForgeSession_CannotDisconnectGitHub(t *testing.T) {
	t.Parallel()
	c := signInReady(t)

	expectPasskeyRequired(t, c, http.MethodDelete, "/api/v1/connections/github", "")
}

func TestSessionKind_ForgeSession_CannotDisconnectForgejo(t *testing.T) {
	t.Parallel()
	c := signInReady(t)

	expectPasskeyRequired(t, c, http.MethodDelete, "/api/v1/connections/forgejo", "")
}

func TestSessionKind_ForgeSession_StillConnectedAfterTheRefusal(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	expectPasskeyRequired(t, c, http.MethodDelete, "/api/v1/connections/github", "")

	_, _, err := c.store.LinkedAccount(t.Context(), "github")

	assert.NoError(t, err)
}

func TestSessionKind_ForgeSession_OtherActionsWorkAsBefore(t *testing.T) {
	t.Parallel()
	c := signInReady(t)

	assert.Equal(t, http.StatusOK, sessionStatus(t, c, forgeSession(t, c)))
}

func TestSessionKind_PasskeySession_CanDisconnectGitHub(t *testing.T) {
	t.Parallel()
	c := signInReady(t)

	resp := doJSON(t, http.MethodDelete, c.srv.URL+"/api/v1/connections/github", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
}

func TestSessionKind_PasskeySession_CanStartAddingAPasskey(t *testing.T) {
	t.Parallel()
	c := signInReady(t)

	resp := doJSON(t, http.MethodPost, c.srv.URL+"/api/v1/auth/credentials/begin", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
}

func TestSessionKind_APIToken_StillPassesTheGuard(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	token := createAPIToken(t, c.srv.URL, c.cookie)

	req, err := http.NewRequest(http.MethodPost, c.srv.URL+"/api/v1/auth/credentials/begin", nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
}

func TestSessionKind_ExpiredForgeSession_IsUnauthorizedNotForbidden(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	session := forgeSession(t, c)
	_, err := c.db.ExecContext(t.Context(), `UPDATE sessions SET expires_at = '2000-01-01 00:00:00' WHERE token = ?`, session.Value)
	require.NoError(t, err)

	resp := doJSON(t, http.MethodPost, c.srv.URL+"/api/v1/auth/credentials/begin", "", session)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}
