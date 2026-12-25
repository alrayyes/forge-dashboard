package api_test

import (
	"database/sql"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	authpkg "github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// holdBoard is a board with no owner and a fake Forgejo to set it up with. The
// fake listens on loopback, so the address rule lets these tests dial it.
type holdBoard struct {
	srv      *httptest.Server
	forge    *fakeForgejoInstance
	auth     *authpkg.Store
	settings *settingspkg.Store
	db       *sql.DB
}

func newHoldBoard(t *testing.T, opts ...func(*api.Deps)) *holdBoard {
	t.Helper()

	b := &holdBoard{forge: newFakeForgejoInstance(t)}
	all := append([]func(*api.Deps){func(d *api.Deps) {
		d.ForgejoOAuth = oauth.NewForgejo(t.Context(), connRedirect, d.SettingsStore)
		d.ForgejoOAuth.UseClientStore(d.SettingsStore)
		d.SetupDialAllow = func(net.IP) bool { return true }
	}}, opts...)
	b.srv, _, b.auth, b.settings, b.db = newTestServerWithDatabase(t, noSources, false, 0, all...)

	return b
}

// send does a JSON request as a browser holding cookies, and does not follow
// redirects.
func (b *holdBoard) send(t *testing.T, method, path, body string, cookies ...*http.Cookie) (codeReply, string) {
	t.Helper()

	req, err := http.NewRequestWithContext(t.Context(), method, b.srv.URL+path, strings.NewReader(body))
	require.NoError(t, err)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for _, c := range cookies {
		req.AddCookie(c)
	}

	client := testClient(t)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	got, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return codeReply{resp.StatusCode, resp.Header, resp.Cookies()}, strings.TrimSpace(string(got))
}

func sessionCookieOf(t *testing.T, resp codeReply) *http.Cookie {
	t.Helper()
	for _, c := range resp.Cookies() {
		if c.Name == authpkg.CookieName {
			return c
		}
	}
	t.Fatal("no session cookie")

	return nil
}

func (b *holdBoard) hold(t *testing.T, cookies ...*http.Cookie) (codeReply, string) {
	t.Helper()

	return b.send(t, http.MethodPost, "/api/v1/auth/setup-hold", `{"forge":"forgejo"}`, cookies...)
}

// takeHold holds setup and returns the cookie that says so.
func (b *holdBoard) takeHold(t *testing.T, cookies ...*http.Cookie) *http.Cookie {
	t.Helper()

	resp, body := b.hold(t, cookies...)
	require.Equal(t, http.StatusOK, resp.StatusCode, body)

	return holdCookie(t, resp)
}

func holdCookie(t *testing.T, resp codeReply) *http.Cookie {
	t.Helper()
	for _, c := range resp.Cookies() {
		if c.Name == authpkg.HoldCookieName {
			return c
		}
	}
	t.Fatal("no hold cookie")

	return nil
}

// begin starts a sign-in with the fake Forgejo and returns its state.
func (b *holdBoard) begin(t *testing.T, hold *http.Cookie) string {
	t.Helper()

	resp, body := b.send(t, http.MethodPost, "/api/v1/connections/forgejo",
		`{"instanceUrl":"`+b.forge.server.URL+`","clientId":"client-id"}`, hold)
	require.Equal(t, http.StatusOK, resp.StatusCode, body)
	var out struct {
		AuthorizeURL string `json:"authorizeUrl"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &out))
	u, err := url.Parse(out.AuthorizeURL)
	require.NoError(t, err)
	b.forge.mu.Lock()
	b.forge.challenge = u.Query().Get("code_challenge")
	b.forge.mu.Unlock()

	return u.Query().Get("state")
}

func (b *holdBoard) callback(t *testing.T, query string, cookies ...*http.Cookie) codeReply {
	t.Helper()

	resp, _ := b.send(t, http.MethodGet, "/api/v1/connections/forgejo/callback?"+query, "", cookies...)

	return resp
}

func (b *holdBoard) lapse(t *testing.T) {
	t.Helper()

	res, err := b.db.ExecContext(t.Context(), `UPDATE setup_hold SET expires_at = ?`, time.Now().Add(-time.Minute).UTC())
	require.NoError(t, err)
	n, err := res.RowsAffected()
	require.NoError(t, err)
	require.EqualValues(t, 1, n)
}

func (b *holdBoard) owned(t *testing.T) bool {
	t.Helper()

	owned, err := b.auth.HasOwner(t.Context())
	require.NoError(t, err)

	return owned
}

func goodCode(state string) string { return "code=good-code&state=" + url.QueryEscape(state) }

func TestSetupHold_StartHoldsSetupForAnHour(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)

	resp, body := b.hold(t)

	require.Equal(t, http.StatusOK, resp.StatusCode, body)
	var out struct {
		Forge     string    `json:"forge"`
		ExpiresAt time.Time `json:"expiresAt"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &out))
	assert.Equal(t, "forgejo", out.Forge)
	assert.WithinDuration(t, time.Now().Add(time.Hour), out.ExpiresAt, time.Minute)
	c := holdCookie(t, resp)
	assert.True(t, c.HttpOnly)
	assert.Equal(t, "/", c.Path)
	assert.Equal(t, http.SameSiteLaxMode, c.SameSite, "Strict would not come back from the forge")
	assert.False(t, c.Secure, "plain HTTP keeps no Secure cookie")
}

func TestSetupHold_RefusesAnUnknownForgeAndAFormPost(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)

	unknown, _ := b.send(t, http.MethodPost, "/api/v1/auth/setup-hold", `{"forge":"gitlab"}`)
	form, _ := sendWith(t, http.MethodPost, b.srv.URL+"/api/v1/auth/setup-hold", `{"forge":"forgejo"}`)

	assert.Equal(t, http.StatusBadRequest, unknown.StatusCode)
	assert.Equal(t, http.StatusUnsupportedMediaType, form.StatusCode)
}

func TestSetupHold_AnotherBrowserIsRefused(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)
	attestation := beginRegistration(t, b.srv)
	hold := b.takeHold(t)

	for name, req := range map[string]struct {
		method, path, body string
		status             int
	}{
		"start a hold":     {http.MethodPost, "/api/v1/auth/setup-hold", `{"forge":"forgejo"}`, http.StatusConflict},
		"read setup":       {http.MethodGet, "/api/v1/setup", "", http.StatusUnauthorized},
		"check an address": {http.MethodPost, "/api/v1/setup/forgejo-instance", `{"instanceUrl":"` + b.forge.server.URL + `"}`, http.StatusUnauthorized},
		"start a sign-in":  {http.MethodPost, "/api/v1/connections/forgejo", `{"instanceUrl":"` + b.forge.server.URL + `","clientId":"x"}`, http.StatusUnauthorized},
		"begin a passkey":  {http.MethodPost, "/api/v1/auth/register/begin", "", http.StatusConflict},
		"finish a passkey": {http.MethodPost, "/api/v1/auth/register/finish", attestation, http.StatusConflict},
	} {
		resp, body := b.send(t, req.method, req.path, req.body)
		assert.Equal(t, req.status, resp.StatusCode, "%s: %s", name, body)
	}
	assert.False(t, b.owned(t))
	_, refused := b.hold(t)
	assert.Contains(t, refused, `"code":"setup_held"`)
	assert.Contains(t, refused, `"heldUntil":"`)
	assert.Contains(t, registrationStatus(t, b.srv), `"heldUntil":"`)
	assert.NotContains(t, registrationStatus(t, b.srv), "holding")
	mine := registrationStatus(t, b.srv, hold)
	assert.Contains(t, mine, `"holding":"forgejo"`)
	assert.NotContains(t, mine, "heldUntil")
}

func TestSetupHold_ItsOwnBrowserStartingAgainDoesNotExtendIt(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)
	first, firstBody := b.hold(t)

	again, againBody := b.hold(t, holdCookie(t, first))

	require.Equal(t, http.StatusOK, again.StatusCode, againBody)
	assert.JSONEq(t, firstBody, againBody)
}

func TestSetupHold_ChooseAnotherWayReleasesIt(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)
	hold := b.takeHold(t)

	stranger, _ := b.send(t, http.MethodDelete, "/api/v1/auth/setup-hold", "")
	_, stillHeld := b.hold(t)
	mine, _ := b.send(t, http.MethodDelete, "/api/v1/auth/setup-hold", "", hold)
	next, body := b.hold(t)

	assert.Equal(t, http.StatusNoContent, stranger.StatusCode)
	assert.Contains(t, stillHeld, "setup_held")
	assert.Equal(t, http.StatusNoContent, mine.StatusCode)
	assert.Equal(t, http.StatusOK, next.StatusCode, body)
}

func TestSetupHold_Lapsed_FreesSetupAndForgetsWhatWasEntered(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)
	hold := b.takeHold(t)
	state := b.begin(t, hold)
	b.lapse(t)

	read, _ := b.send(t, http.MethodGet, "/api/v1/setup", "", hold)
	b.callback(t, goodCode(state), hold)
	next := b.takeHold(t)
	_, view := b.send(t, http.MethodGet, "/api/v1/setup", "", next)

	assert.Equal(t, http.StatusUnauthorized, read.StatusCode)
	assert.False(t, b.owned(t))
	assert.Empty(t, b.forge.received())
	assert.NotContains(t, view, b.forge.server.URL)
	assert.NotContains(t, view, "client-id")
}

func TestSetupHold_ForgejoSignInMakesItsAccountTheOwner(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)
	hold := b.takeHold(t)

	resp := b.callback(t, goodCode(b.begin(t, hold)), hold)

	require.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, "/setup", resp.Header.Get("Location"))
	assert.True(t, b.owned(t))
	session := sessionCookieOf(t, resp)
	_, who := b.send(t, http.MethodGet, "/api/v1/auth/session", "", session)
	assert.Contains(t, who, `"signedInWith":"Forgejo"`)
	enabled, err := b.settings.SignInEnabled(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.True(t, enabled)
	_, view := b.send(t, http.MethodGet, "/api/v1/setup", "", session)
	assert.Contains(t, view, `"account":"alice"`)
	assert.JSONEq(t, `{"open":false,"reset":false,"setupCodeRequired":false}`, registrationStatus(t, b.srv))
	late, _ := b.hold(t)
	assert.Equal(t, http.StatusForbidden, late.StatusCode)
}

func TestSetupHold_CancelledAtForgejoKeepsWhatWasTyped(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)
	hold := b.takeHold(t)
	state := b.begin(t, hold)

	resp := b.callback(t, "error=access_denied&state="+url.QueryEscape(state), hold)

	require.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, "/setup?error=access_denied", resp.Header.Get("Location"))
	assert.False(t, b.owned(t))
	_, view := b.send(t, http.MethodGet, "/api/v1/setup", "", hold)
	assert.Contains(t, view, `"instanceUrl":"`+b.forge.server.URL+`"`)
	assert.Contains(t, view, `"clientId":"client-id"`)
	assert.Contains(t, view, `"holding":true`)
	assert.NotContains(t, view, `"registered"`)
}

func TestSetupHold_OnlyItsOwnAttemptCanFinishIt(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)
	first := b.takeHold(t)
	theirs := b.begin(t, first)
	b.send(t, http.MethodDelete, "/api/v1/auth/setup-hold", "", first)
	second := b.takeHold(t)

	b.callback(t, goodCode(theirs), second)
	b.callback(t, goodCode(theirs), first)

	assert.False(t, b.owned(t))
	assert.Empty(t, b.forge.received())
}

// A sign-in started under one hold can't be finished once it has ended.
func TestSetupHold_AnAttemptDoesNotOutliveTheHold(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)
	hold := b.takeHold(t)
	state := b.begin(t, hold)
	b.lapse(t)
	owner, _, _ := registerViaRealCeremony(t, b.srv)

	b.callback(t, goodCode(state), owner)

	assert.Empty(t, b.forge.received())
	_, _, err := b.settings.OAuthToken(t.Context(), "forgejo")
	assert.ErrorIs(t, err, settingspkg.ErrNotFound)
}

func TestSetupHold_AfterAReset(t *testing.T) {
	t.Parallel()

	t.Run("takes the setup code", func(t *testing.T) {
		t.Parallel()
		b := newHoldBoard(t)
		registerViaRealCeremony(t, b.srv)
		res, err := b.auth.ResetPasskeys(t.Context(), false)
		require.NoError(t, err)

		refused, body := b.hold(t)
		accepted, _ := enterCode(t, b.srv, res.SetupCode)
		held, heldBody := b.hold(t, passCookie(t, accepted))

		assert.Equal(t, http.StatusForbidden, refused.StatusCode)
		assert.Contains(t, body, "setup_code_required")
		assert.Equal(t, http.StatusOK, held.StatusCode, heldBody)
	})

	t.Run("says nothing about the account linked before", func(t *testing.T) {
		t.Parallel()
		b := newHoldBoard(t)
		hold := b.takeHold(t)
		b.callback(t, goodCode(b.begin(t, hold)), hold)
		res, err := b.auth.ResetPasskeys(t.Context(), false)
		require.NoError(t, err)
		accepted, _ := enterCode(t, b.srv, res.SetupCode)
		next := b.takeHold(t, passCookie(t, accepted))

		_, view := b.send(t, http.MethodGet, "/api/v1/setup", "", next)

		assert.Contains(t, view, `"linked":false`)
		assert.NotContains(t, view, "alice")
		assert.Contains(t, view, b.forge.server.URL, "the address saved before stays filled in")
		assert.Contains(t, view, `"registered":true`, "so step 1 need not be done again")
	})
}

// A visitor with a hold has no session, so nothing about the GitHub App is
// theirs to change yet.
func TestSetupHold_GivesNoAccessToTheGitHubApp(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)
	hold := b.takeHold(t)

	for _, req := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/connections/github/app"},
		{http.MethodPut, "/api/v1/connections/github/app"},
		{http.MethodDelete, "/api/v1/connections/github/app"},
		{http.MethodPost, "/api/v1/connections/github/app/manifest"},
		{http.MethodPost, "/api/v1/connections/github"},
		{http.MethodPut, "/api/v1/settings"},
	} {
		resp, body := b.send(t, req.method, req.path, "{}", hold)
		assert.Equal(t, http.StatusUnauthorized, resp.StatusCode, "%s %s: %s", req.method, req.path, body)
	}
}

// Without a session only public addresses are dialled.
func TestSetupHold_DialsNoPrivateAddress(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t, func(d *api.Deps) { d.SetupDialAllow = nil })
	hold := b.takeHold(t)

	checked, body := b.send(t, http.MethodPost, "/api/v1/setup/forgejo-instance", `{"instanceUrl":"`+b.forge.server.URL+`"}`, hold)
	b.callback(t, goodCode(b.begin(t, hold)), hold)

	assert.Equal(t, http.StatusBadRequest, checked.StatusCode, body)
	assert.Contains(t, body, "nothing at that address answered like a Forgejo")
	assert.Empty(t, b.forge.received())
	assert.False(t, b.owned(t))
}

func TestSetupHold_LimitsHowOftenOneAddressStartsOne(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)
	for range api.SetupHoldTries {
		hold := b.takeHold(t)
		b.takeHold(t, hold) // starting again is not a new hold
		b.send(t, http.MethodDelete, "/api/v1/auth/setup-hold", "", hold)
	}

	refused, body := b.hold(t)

	assert.Equal(t, http.StatusTooManyRequests, refused.StatusCode, body)
	assert.NotEmpty(t, refused.Header.Get("Retry-After"))
}

func TestSetupHold_EndsWhenTheServerRestarts(t *testing.T) {
	t.Parallel()
	b := newHoldBoard(t)
	b.takeHold(t)

	require.NoError(t, b.auth.ClearSetupHold(t.Context()))

	resp, body := b.hold(t)
	assert.Equal(t, http.StatusOK, resp.StatusCode, body)
}
