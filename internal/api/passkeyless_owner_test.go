package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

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

// The disconnect exception ships with the last-way-in rule (#8446).
func TestPasskeylessOwner_ForgeSessionStillCannotDisconnect(t *testing.T) {
	t.Parallel()
	c := passkeylessFixture(t)

	expectPasskeyRequired(t, c, http.MethodDelete, "/api/v1/connections/github", "")
	expectPasskeyRequired(t, c, http.MethodDelete, "/api/v1/connections/forgejo", "")
}
