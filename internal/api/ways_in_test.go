package api_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type wayInAnswer struct {
	Status int
	Code   string
}

func refusalOf(t *testing.T, method, url, body string, cookie *http.Cookie) wayInAnswer {
	t.Helper()

	resp := doJSON(t, method, url, body, cookie)
	defer func() { _ = resp.Body.Close() }()
	got := map[string]string{}
	_ = json.NewDecoder(resp.Body).Decode(&got)

	return wayInAnswer{Status: resp.StatusCode, Code: got["code"]}
}

var (
	lastWayIn       = wayInAnswer{Status: http.StatusConflict, Code: "last_way_in"}
	passkeyRequired = wayInAnswer{Status: http.StatusForbidden, Code: "passkey_required"}
	done            = wayInAnswer{Status: http.StatusNoContent}
)

func onlyPasskeyPath(t *testing.T, c *ghConnFixture) string {
	t.Helper()

	resp := doJSON(t, http.MethodGet, c.srv.URL+"/api/v1/auth/credentials", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()
	var creds []struct{ ID string }
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&creds))
	require.Len(t, creds, 1)

	return "/api/v1/auth/credentials/" + creds[0].ID
}

func TestWaysIn_PasskeySessionRemovesTheLastPasskeyWhileAForgeSignsIn(t *testing.T) {
	t.Parallel()
	c := signInReady(t)

	got := refusalOf(t, http.MethodDelete, c.srv.URL+onlyPasskeyPath(t, c), "", c.cookie)

	assert.Equal(t, done, got)
	assert.Equal(t, false, getJSON(t, c.srv.URL+"/api/v1/auth/methods")["passkey"])
	assert.Equal(t, false, getJSON(t, c.srv.URL+"/api/v1/auth/methods")["registrationOpen"])
}

func TestWaysIn_ForgeSessionCannotRemoveTheLastPasskey(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	path := onlyPasskeyPath(t, c)

	got := refusalOf(t, http.MethodDelete, c.srv.URL+path, "", forgeSession(t, c))

	assert.Equal(t, passkeyRequired, got)
	assert.Equal(t, path, onlyPasskeyPath(t, c))
}

func TestWaysIn_PasskeylessForgeSessionCannotDisconnectTheOnlyWayIn(t *testing.T) {
	t.Parallel()
	c := passkeylessFixture(t)

	got := refusalOf(t, http.MethodDelete, c.srv.URL+"/api/v1/connections/github", "", forgeSession(t, c))

	assert.Equal(t, lastWayIn, got)
	assert.Equal(t, 1, c.rows(t))
	c.gh.mu.Lock()
	defer c.gh.mu.Unlock()
	assert.Zero(t, c.gh.grants, "the grant was withdrawn for a disconnect that was refused")
}

func TestWaysIn_PasskeylessForgeSessionDisconnectsWhileAnotherForgeSignsIn(t *testing.T) {
	t.Parallel()
	c := passkeylessFixture(t)
	session := forgeSession(t, c)
	linkForge(t, c.store, "forgejo", 7)
	optIn(t, c.store, "forgejo")

	got := refusalOf(t, http.MethodDelete, c.srv.URL+"/api/v1/connections/github", "", session)

	assert.Equal(t, done, got)
	assert.Zero(t, c.rows(t))
}

func TestWaysIn_PasskeylessForgeSessionCannotTurnOffTheOnlyWayIn(t *testing.T) {
	t.Parallel()
	c := passkeylessFixture(t)

	got := refusalOf(t, http.MethodPut, c.srv.URL+"/api/v1/connections/github/sign-in", `{"enabled":false}`, forgeSession(t, c))

	assert.Equal(t, lastWayIn, got)
	assert.Len(t, getJSON(t, c.srv.URL+"/api/v1/auth/methods")["oauth"], 1)
}

func TestWaysIn_LinkingAnotherAccountOverTheOnlyWayInIsRefused(t *testing.T) {
	t.Parallel()
	c := passkeylessFixture(t)
	c.cookie = forgeSession(t, c)
	c.gh.userID.Store(2002)

	resp := c.callback(t, "code=good-code&state="+url.QueryEscape(c.begin(t)))

	defer func() { _ = resp.Body.Close() }()
	assert.Equal(t, "last_way_in", setupErrorOf(t, resp))
	_, id, err := c.store.LinkedAccount(t.Context(), "github")
	require.NoError(t, err)
	assert.Equal(t, int64(1001), id)
}

// appFixture is passkeylessFixture on a board whose GitHub App is saved, and a
// forge session for it.
func appFixture(t *testing.T) (*ghConnFixture, *fakeAppRuntime, *http.Cookie) {
	t.Helper()

	runtime := &fakeAppRuntime{now: api.GitHubAppInUse{Configured: true, ID: 111}}
	c := newGHConnFixture(t, true, func(d *api.Deps) {
		d.GitHubAppRuntime = runtime
		d.GitHubAppVerifier = &fakeAppVerifier{identity: enteredIdentity()}
		d.GitHubAppCreator = &fakeAppCreator{}
		d.PublicOrigin = testOrigin
	})
	c.connect(t)
	optIn(t, c.store, "github")
	_, err := c.db.ExecContext(t.Context(), `UPDATE users SET credentials_json = '[]'`)
	require.NoError(t, err)

	return c, runtime, forgeSession(t, c)
}

func TestWaysIn_AnotherAppIsRefusedWhileGitHubIsTheOnlyWayIn(t *testing.T) {
	t.Parallel()
	c, runtime, session := appFixture(t)

	got := refusalOf(t, http.MethodPut, c.srv.URL+appURL, saveBody, session)

	assert.Equal(t, lastWayIn, got)
	assert.Zero(t, runtime.calls)
	_, found, err := c.store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, found, "the refused App was saved")
}

func TestWaysIn_CreatingAnAppIsRefusedBeforeLeavingForGitHub(t *testing.T) {
	t.Parallel()
	c, _, session := appFixture(t)

	got := refusalOf(t, http.MethodPost, c.srv.URL+manifestURL, `{"webhook":false}`, session)

	assert.Equal(t, lastWayIn, got)
}

func TestWaysIn_SessionSaysWhichForgeItStartedWith(t *testing.T) {
	t.Parallel()
	c := signInReady(t)

	resp := doJSON(t, http.MethodGet, c.srv.URL+"/api/v1/auth/session", "", forgeSession(t, c))
	defer func() { _ = resp.Body.Close() }()
	var got map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&got))

	assert.Equal(t, "GitHub", got["signedInWith"])
}
