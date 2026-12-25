package api_test

import (
	"database/sql"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	authpkg "github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/ratelimit"
	"github.com/descope/virtualwebauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

const refusedCodeBody = `{"code":"setup_code_refused","error":"that code didn't work"}`

// resetServer is a server whose owner was reset on the host, with the code the
// reset printed.
func resetServer(t *testing.T, opts ...func(*api.Deps)) (*httptest.Server, *authpkg.Store, *sql.DB, string) {
	t.Helper()
	srv, _, store, _, db := newTestServerWithDatabase(t, noSources, false, 0, opts...)
	registerViaRealCeremony(t, srv)
	res, err := store.ResetPasskeys(t.Context(), false)
	require.NoError(t, err)

	return srv, store, db, res.SetupCode
}

// codeReply is what these tests read of an answer; the body is closed by then.
type codeReply struct {
	StatusCode int
	Header     http.Header
	cookies    []*http.Cookie
}

func (r codeReply) Cookies() []*http.Cookie { return r.cookies }

func sendWith(t *testing.T, method, url, body string, cookies ...*http.Cookie) (codeReply, string) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, url, strings.NewReader(body))
	require.NoError(t, err)
	for _, c := range cookies {
		req.AddCookie(c)
	}
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	got, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return codeReply{resp.StatusCode, resp.Header, resp.Cookies()}, strings.TrimSpace(string(got))
}

func enterCode(t *testing.T, srv *httptest.Server, code string) (codeReply, string) {
	t.Helper()

	return sendWith(t, http.MethodPost, srv.URL+"/api/v1/auth/setup-code", `{"code":"`+code+`"}`)
}

func passCookie(t *testing.T, resp codeReply) *http.Cookie {
	t.Helper()
	for _, c := range resp.Cookies() {
		if c.Name == authpkg.SetupCookieName {
			return c
		}
	}
	t.Fatal("no setup cookie")

	return nil
}

// beginRegistration starts a ceremony and signs its challenge.
func beginRegistration(t *testing.T, srv *httptest.Server, cookies ...*http.Cookie) string {
	t.Helper()
	resp, options := sendWith(t, http.MethodPost, srv.URL+"/api/v1/auth/register/begin", "", cookies...)
	require.Equal(t, http.StatusOK, resp.StatusCode, options)
	parsed, err := virtualwebauthn.ParseAttestationOptions(options)
	require.NoError(t, err)
	rp := virtualwebauthn.RelyingParty{Name: "Forge Board Test", ID: testRPID, Origin: testOrigin}

	return virtualwebauthn.CreateAttestationResponse(rp, virtualwebauthn.NewAuthenticator(),
		virtualwebauthn.NewCredential(virtualwebauthn.KeyTypeEC2), *parsed)
}

func registrationStatus(t *testing.T, srv *httptest.Server, cookies ...*http.Cookie) string {
	t.Helper()
	resp, body := sendWith(t, http.MethodGet, srv.URL+"/api/v1/auth/registration-status", "", cookies...)
	require.Equal(t, http.StatusOK, resp.StatusCode, body)

	return body
}

func TestSetupCode_ResetBoard_RefusesRegistrationWithoutTheCode(t *testing.T) {
	t.Parallel()
	srv, _, _, _ := resetServer(t)

	resp, body := sendWith(t, http.MethodPost, srv.URL+"/api/v1/auth/register/begin", "")

	assert.Equal(t, http.StatusForbidden, resp.StatusCode)
	assert.Contains(t, body, `"code":"setup_code_required"`)
	assert.JSONEq(t, `{"open":true,"reset":true,"setupCodeRequired":true}`, registrationStatus(t, srv))
}

func TestSetupCode_NeverOwnedBoard_AsksNoCode(t *testing.T) {
	t.Parallel()
	srv, _, _, _, _ := newTestServerWithDatabase(t, noSources, false, 0)

	assert.JSONEq(t, `{"open":true,"reset":false,"setupCodeRequired":false}`, registrationStatus(t, srv))
	registerViaRealCeremony(t, srv)
}

func TestSetupCode_WrongAndUsedCodesAnswerAlike(t *testing.T) {
	t.Parallel()
	srv, _, _, code := resetServer(t)

	wrong, wrongBody := enterCode(t, srv, "0000-0000-0000-0000")
	right, _ := enterCode(t, srv, code)
	used, usedBody := enterCode(t, srv, code)

	assert.Equal(t, http.StatusForbidden, wrong.StatusCode)
	assert.Equal(t, http.StatusNoContent, right.StatusCode)
	assert.Equal(t, http.StatusForbidden, used.StatusCode)
	assert.JSONEq(t, refusedCodeBody, wrongBody)
	assert.JSONEq(t, refusedCodeBody, usedBody)
	assert.Empty(t, used.Cookies())
}

func TestSetupCode_UsedCodeStaysDeadAfterARestart(t *testing.T) {
	t.Parallel()
	srv, _, db, code := resetServer(t)
	enterCode(t, srv, code)

	restarted := authpkg.NewStore(db)
	require.NoError(t, restarted.Init(t.Context()))
	_, err := restarted.AcceptSetupCode(t.Context(), code, time.Now())

	assert.ErrorIs(t, err, authpkg.ErrSetupCodeRefused)
}

func TestSetupCode_OnlyTheBrowserThatEnteredItCanFinish(t *testing.T) {
	t.Parallel()
	srv, store, _, code := resetServer(t)
	accepted, _ := enterCode(t, srv, code)
	pass := passCookie(t, accepted)

	assert.True(t, pass.HttpOnly)
	assert.Equal(t, "/api/v1/auth", pass.Path)
	assert.Equal(t, http.SameSiteStrictMode, pass.SameSite)
	assert.JSONEq(t, `{"open":true,"reset":true,"setupCodeRequired":false}`, registrationStatus(t, srv, pass))

	attestation := beginRegistration(t, srv, pass)
	stranger, body := sendWith(t, http.MethodPost, srv.URL+"/api/v1/auth/register/finish", attestation)
	assert.Equal(t, http.StatusForbidden, stranger.StatusCode)
	assert.Contains(t, body, `"code":"setup_code_required"`)
	owned, err := store.HasOwner(t.Context())
	require.NoError(t, err)
	require.False(t, owned)

	finished, body := sendWith(t, http.MethodPost, srv.URL+"/api/v1/auth/register/finish", beginRegistration(t, srv, pass), pass)
	assert.Equal(t, http.StatusOK, finished.StatusCode, body)
	assert.JSONEq(t, `{"open":false,"reset":false,"setupCodeRequired":false}`, registrationStatus(t, srv))
}

func TestSetupCode_TooManyTries_RefusesEvenTheRightCodeUntilTheWaitEnds(t *testing.T) {
	t.Parallel()
	now := time.Now()
	srv, _, _, code := resetServer(t, func(d *api.Deps) {
		d.SetupCodeLimiter = ratelimit.New(api.SetupCodeTries, api.SetupCodeWait, func() time.Time { return now })
	})
	for range api.SetupCodeTries {
		enterCode(t, srv, "0000-0000-0000-0000")
	}

	refused, body := enterCode(t, srv, code)
	assert.Equal(t, http.StatusTooManyRequests, refused.StatusCode)
	assert.Equal(t, "300", refused.Header.Get("Retry-After"))
	assert.Contains(t, body, "too many tries")

	now = now.Add(api.SetupCodeWait)
	accepted, _ := enterCode(t, srv, code)
	assert.Equal(t, http.StatusNoContent, accepted.StatusCode)
}

func TestSetupCode_LimitedWithNoLimiterConfigured(t *testing.T) {
	t.Parallel()
	srv, _, _, code := resetServer(t)
	for range api.SetupCodeTries {
		enterCode(t, srv, "0000-0000-0000-0000")
	}

	refused, _ := enterCode(t, srv, code)

	assert.Equal(t, http.StatusTooManyRequests, refused.StatusCode)
}

func TestSetupCode_AnAPITokenCannotAddAPasskeyAroundIt(t *testing.T) {
	t.Parallel()
	srv, store, _, _ := resetServer(t)
	raw, _, err := store.CreateAPIToken(t.Context(), "script", time.Now().Add(time.Hour))
	require.NoError(t, err)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srv.URL+"/api/v1/auth/credentials/begin", nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+raw)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusForbidden, resp.StatusCode)
	assert.Contains(t, readAll(t, resp), `"code":"setup_code_required"`)
}

func TestSetupCode_ForgeSignInStaysOffUntilTheNewOwnerAllowsIt(t *testing.T) {
	t.Parallel()
	srv, _, store, settingsStore, _ := newTestServerWithDatabase(t, noSources, false, 0)
	registerViaRealCeremony(t, srv)
	require.NoError(t, settingsStore.SaveOAuthAccount(t.Context(), "github", "https://github.com", 42, "",
		&oauth2.Token{AccessToken: "a", RefreshToken: "r"}))
	require.NoError(t, settingsStore.SetSignIn(t.Context(), "github", true))

	store.SetOnReset(settingsStore.RevokeSignIns)
	res, err := store.ResetPasskeys(t.Context(), false)
	require.NoError(t, err)

	enabled, err := settingsStore.SignInEnabled(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, enabled)

	accepted, _ := enterCode(t, srv, res.SetupCode)
	pass := passCookie(t, accepted)
	finished, body := sendWith(t, http.MethodPost, srv.URL+"/api/v1/auth/register/finish", beginRegistration(t, srv, pass), pass)
	require.Equal(t, http.StatusOK, finished.StatusCode, body)
	_, methods := sendWith(t, http.MethodGet, srv.URL+"/api/v1/auth/methods", "")
	assert.NotContains(t, methods, "github")

	require.NoError(t, settingsStore.SetSignIn(t.Context(), "github", true))
	_, methods = sendWith(t, http.MethodGet, srv.URL+"/api/v1/auth/methods", "")
	assert.Contains(t, methods, "github")
}
