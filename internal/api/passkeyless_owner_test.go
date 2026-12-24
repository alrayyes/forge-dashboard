package api_test

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/descope/virtualwebauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// passkeylessFixture is an owner with a linked, opted-in GitHub account and no
// passkey.
func passkeylessFixture(t *testing.T) *ghConnFixture {
	t.Helper()

	c := signInReady(t)
	_, err := c.db.ExecContext(t.Context(), `UPDATE users SET credentials_json = '[]'`)
	require.NoError(t, err)

	return c
}

func getJSON(t *testing.T, url string) map[string]any {
	t.Helper()

	resp := doJSON(t, http.MethodGet, url, "", nil)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var body map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))

	return body
}

// beginPasskey starts adding a passkey and returns what the browser would
// answer with.
func beginPasskey(t *testing.T, c *ghConnFixture, session *http.Cookie) string {
	t.Helper()

	resp := doJSON(t, http.MethodPost, c.srv.URL+"/api/v1/auth/credentials/begin", "", session)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	options, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	parsed, err := virtualwebauthn.ParseAttestationOptions(string(options))
	require.NoError(t, err)

	rp := virtualwebauthn.RelyingParty{Name: "Forge Board Test", ID: testRPID, Origin: testOrigin}

	return virtualwebauthn.CreateAttestationResponse(rp, virtualwebauthn.NewAuthenticator(),
		virtualwebauthn.NewCredential(virtualwebauthn.KeyTypeEC2), *parsed)
}

func finishPasskey(t *testing.T, c *ghConnFixture, session *http.Cookie, answer string) (int, string) {
	t.Helper()

	resp := doJSON(t, http.MethodPost, c.srv.URL+"/api/v1/auth/credentials/finish?label=new", answer, session)
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return resp.StatusCode, strings.TrimSpace(string(body))
}

func TestPasskeylessOwner_RegistrationStaysClosed(t *testing.T) {
	t.Parallel()
	c := passkeylessFixture(t)

	assert.Equal(t, false, getJSON(t, c.srv.URL+"/api/v1/auth/registration-status")["open"])
	resp := doJSON(t, http.MethodPost, c.srv.URL+"/api/v1/auth/register/begin", "", nil)
	defer func() { _ = resp.Body.Close() }()
	assert.Equal(t, http.StatusForbidden, resp.StatusCode)
}

func TestPasskeylessOwner_LoginPageOffersTheForgeAndNoPasskey(t *testing.T) {
	t.Parallel()
	c := passkeylessFixture(t)

	got := getJSON(t, c.srv.URL+"/api/v1/auth/methods")

	assert.Equal(t, false, got["passkey"])
	assert.Equal(t, false, got["registrationOpen"])
	assert.Len(t, got["oauth"], 1)
}

func TestPasskeylessOwner_SignsInWithTheLinkedAccount(t *testing.T) {
	t.Parallel()
	c := passkeylessFixture(t)

	session := forgeSession(t, c)

	assert.Equal(t, "forge", sessionKindOf(t, c.srv.URL, session, ""))
}

func TestPasskeylessOwner_ForgeSessionAddsOnePasskeyAndNoMore(t *testing.T) {
	t.Parallel()
	c := passkeylessFixture(t)
	session := forgeSession(t, c)

	status, body := finishPasskey(t, c, session, beginPasskey(t, c, session))

	require.Equal(t, http.StatusCreated, status, body)
	assert.Equal(t, true, getJSON(t, c.srv.URL+"/api/v1/auth/methods")["passkey"])
	for _, path := range []string{"/api/v1/auth/credentials/begin", "/api/v1/auth/credentials/finish?label=x"} {
		resp := doJSON(t, http.MethodPost, c.srv.URL+path, "{}", session)
		assert.Equal(t, http.StatusForbidden, resp.StatusCode, path)
		require.NoError(t, resp.Body.Close())
	}
}

// A ceremony begun while there was no passkey buys nothing once there is one.
func TestPasskeylessOwner_ForgeSessionCannotFinishOnceAPasskeyExists(t *testing.T) {
	t.Parallel()
	c := passkeylessFixture(t)
	session := forgeSession(t, c)
	answer := beginPasskey(t, c, session)
	status, body := finishPasskey(t, c, c.cookie, beginPasskey(t, c, c.cookie))
	require.Equal(t, http.StatusCreated, status, body)

	status, body = finishPasskey(t, c, session, answer)

	assert.Equal(t, http.StatusForbidden, status)
	assert.Contains(t, body, "passkey_required")
}

// The disconnect exception ships with the last-way-in rule (#8446).
func TestPasskeylessOwner_ForgeSessionStillCannotDisconnect(t *testing.T) {
	t.Parallel()
	c := passkeylessFixture(t)

	expectPasskeyRequired(t, c, http.MethodDelete, "/api/v1/connections/github", "")
	expectPasskeyRequired(t, c, http.MethodDelete, "/api/v1/connections/forgejo", "")
}
