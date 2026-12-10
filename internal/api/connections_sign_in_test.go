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
