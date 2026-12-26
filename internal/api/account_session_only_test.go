package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/descope/virtualwebauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// firstID is the id of the first item of a JSON list read with the session.
func firstID(t *testing.T, url string, cookie *http.Cookie) string {
	t.Helper()

	resp := doJSON(t, http.MethodGet, url, "", cookie)
	defer func() { _ = resp.Body.Close() }()
	var items []struct{ ID string }
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&items))
	require.NotEmpty(t, items)

	return items[0].ID
}

func bodyOf(t *testing.T, url string, cookie *http.Cookie) string {
	t.Helper()

	resp := doJSON(t, http.MethodGet, url, "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	return readAll(t, resp)
}

func TestAccountWrites_APIToken_NeedsASession(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		method string
		// list is the read whose answer must not change; byID appends the
		// first listed id to path.
		path, list, body string
		byID             bool
	}{
		"rename a passkey": {method: http.MethodPatch, path: "/api/v1/auth/credentials/", list: "/api/v1/auth/credentials", body: `{"label":"renamed"}`, byID: true},
		"delete a passkey": {method: http.MethodDelete, path: "/api/v1/auth/credentials/", list: "/api/v1/auth/credentials", byID: true},
		"start a passkey":  {method: http.MethodPost, path: "/api/v1/auth/credentials/begin", list: "/api/v1/auth/credentials"},
		"create a token":   {method: http.MethodPost, path: "/api/v1/tokens", list: "/api/v1/tokens", body: tokenCreateBody("another")},
		"revoke a token":   {method: http.MethodDelete, path: "/api/v1/tokens/", list: "/api/v1/tokens", byID: true},
		"save settings":    {method: http.MethodPut, path: "/api/v1/settings", list: "/api/v1/settings", body: `{"renovateRebaseLabel":"changed"}`},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srv := newTestServer(t)
			cookie, _, _ := registerViaRealCeremony(t, srv)
			token := createTestAPIToken(t, srv.URL, cookie)
			path := tc.path
			if tc.byID {
				path += firstID(t, srv.URL+tc.list, cookie)
			}
			// The first use of a token records when it was last used, so use
			// it once before taking the reading that must not change.
			_ = doWithBearer(t, http.MethodGet, srv.URL+tc.list, "", token).Body.Close()
			before := bodyOf(t, srv.URL+tc.list, cookie)

			resp := doWithBearer(t, tc.method, srv.URL+path, tc.body, token)
			defer func() { _ = resp.Body.Close() }()

			require.Equal(t, http.StatusForbidden, resp.StatusCode)
			var got map[string]string
			require.NoError(t, json.NewDecoder(resp.Body).Decode(&got))
			assert.Equal(t, "this endpoint is for a signed-in browser session, not an API token", got["error"])
			assert.Equal(t, before, bodyOf(t, srv.URL+tc.list, cookie))
		})
	}
}

// The browser starts the ceremony, so that only the token on the second half
// is what gets refused.
func TestAccountWrites_APIToken_CannotFinishAddingAPasskey(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	token := createTestAPIToken(t, srv.URL, cookie)
	rp := virtualwebauthn.RelyingParty{Name: "Forge Board Test", ID: testRPID, Origin: testOrigin}
	_, options := sendWith(t, http.MethodPost, srv.URL+"/api/v1/auth/credentials/begin", "", cookie)
	parsed, err := virtualwebauthn.ParseAttestationOptions(options)
	require.NoError(t, err)
	require.NotNil(t, parsed)
	answer := virtualwebauthn.CreateAttestationResponse(rp, virtualwebauthn.NewAuthenticator(),
		virtualwebauthn.NewCredential(virtualwebauthn.KeyTypeEC2), *parsed)

	resp := doWithBearer(t, http.MethodPost, srv.URL+"/api/v1/auth/credentials/finish?label=second", answer, token)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusForbidden, resp.StatusCode)
	assert.JSONEq(t, `{"error":"this endpoint is for a signed-in browser session, not an API token"}`, readAll(t, resp))
	assert.Len(t, listCredentialsAs(t, srv, cookie), 1)
}

func TestAccountWrites_APIToken_StillReadsAndSetsDisplayChoices(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	token := createTestAPIToken(t, srv.URL, cookie)

	for name, tc := range map[string]struct{ method, path, body string }{
		"read settings":   {method: http.MethodGet, path: "/api/v1/settings"},
		"read summary":    {method: http.MethodGet, path: "/api/v1/settings/summary"},
		"read passkeys":   {method: http.MethodGet, path: "/api/v1/auth/credentials"},
		"read tokens":     {method: http.MethodGet, path: "/api/v1/tokens"},
		"change theme":    {method: http.MethodPut, path: "/api/v1/settings/theme", body: `{"theme":"dark"}`},
		"change timezone": {method: http.MethodPut, path: "/api/v1/settings/timezone", body: `{"timezone":"Europe/Amsterdam"}`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			resp := doWithBearer(t, tc.method, srv.URL+tc.path, tc.body, token)
			defer func() { _ = resp.Body.Close() }()

			assert.Equal(t, http.StatusOK, resp.StatusCode)
		})
	}
}
