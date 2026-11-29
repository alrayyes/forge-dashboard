package api_test

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	connRedirect  = testOrigin + "/api/v1/connections/forgejo/callback"
	connAccessTok = "access-token-SECRET-1"
	connRefreshTk = "refresh-token-SECRET-1"
)

// fakeForgejoInstance serves the OAuth endpoints and the account read.
type fakeForgejoInstance struct {
	holdExchange atomic.Pointer[hold] // set by a test to hold an exchange half way

	server    *httptest.Server
	mu        sync.Mutex
	challenge string
	// grants counts the codes exchanged, so each sign-in gets its own pair.
	grants int
	// refresh is the refresh token that still works, per client id. As on
	// Forgejo, a client's next code exchange or refresh retires its last one.
	refresh map[string]string
	forms   []url.Values // every token request, as received
}

func (f *fakeForgejoInstance) received() []url.Values {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]url.Values(nil), f.forms...)
}

// pairToken is the token the nth sign-in is given: first, with its number.
func pairToken(first string, n int) string {
	return strings.TrimSuffix(first, "1") + strconv.Itoa(n)
}

func newFakeForgejoInstance(t *testing.T) *fakeForgejoInstance {
	t.Helper()

	f := &fakeForgejoInstance{refresh: map[string]string{}}
	mux := http.NewServeMux()
	mux.HandleFunc("/login/oauth/access_token", func(w http.ResponseWriter, r *http.Request) {
		f.holdExchange.Load().wait()
		_ = r.ParseForm()
		f.mu.Lock()
		defer f.mu.Unlock()

		f.forms = append(f.forms, r.PostForm)
		id := r.PostForm.Get("client_id")
		if r.PostForm.Get("grant_type") == "refresh_token" {
			if r.PostForm.Get("refresh_token") != f.refresh[id] {
				w.WriteHeader(http.StatusBadRequest)

				return
			}
			f.refresh[id] += "-rotated"
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"access_token": "access-refreshed", "refresh_token": f.refresh[id], "token_type": "bearer", "expires_in": 3600,
			})

			return
		}

		sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
		if r.PostForm.Get("code") != "good-code" ||
			r.PostForm.Get("redirect_uri") != connRedirect ||
			base64.RawURLEncoding.EncodeToString(sum[:]) != f.challenge {
			// What a proxy or a hostile instance may do: put what it was sent in
			// the error. The tests below check none of it comes back out.
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]string{
				"error":             "invalid_grant",
				"error_description": "denied " + r.PostForm.Get("code") + " " + r.PostForm.Get("client_secret") + " " + r.PostForm.Get("code_verifier"),
			})

			return
		}
		f.grants++
		f.refresh[id] = pairToken(connRefreshTk, f.grants)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token": pairToken(connAccessTok, f.grants), "refresh_token": f.refresh[id], "token_type": "bearer", "expires_in": 3600,
		})
	})
	mux.HandleFunc("/api/v1/version", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"version": "11.0.0"})
	})
	mux.HandleFunc("/api/v1/user", func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer "+strings.TrimSuffix(connAccessTok, "1")) {
			http.Error(w, "no", http.StatusUnauthorized)

			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"login": "alice"})
	})
	f.server = httptest.NewServer(mux)
	t.Cleanup(f.server.Close)

	return f
}

type connFixture struct {
	srv    *httptest.Server
	cookie *http.Cookie
	forge  *fakeForgejoInstance
	db     *sql.DB
	store  *settingspkg.Store
	conn   *oauth.Forgejo
}

func newConnFixture(t *testing.T, configured bool) *connFixture {
	t.Helper()

	c := &connFixture{forge: newFakeForgejoInstance(t)}
	srv, _, _, _, db, _ := newTestServerWithDatabase(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0,
		func(d *api.Deps) {
			c.store = d.SettingsStore
			if configured {
				d.ForgejoOAuth = oauth.NewForgejo(t.Context(), "client-id", "client-secret", connRedirect, d.SettingsStore)
				d.ForgejoOAuth.UseClientStore(d.SettingsStore)
				c.conn = d.ForgejoOAuth
			}
		})
	c.srv, c.db = srv, db
	c.cookie, _, _ = registerViaRealCeremony(t, srv)

	return c
}

func (c *connFixture) start(t *testing.T, instance string) (int, map[string]any) {
	t.Helper()

	resp := doJSON(t, http.MethodPost, c.srv.URL+"/api/v1/connections/forgejo", `{"instanceUrl":"`+instance+`"}`, c.cookie)
	defer func() { _ = resp.Body.Close() }()
	var body map[string]any
	require.NoError(t, readJSON(resp, &body))

	return resp.StatusCode, body
}

// begin starts a sign-in against the fake instance and returns its state.
func (c *connFixture) begin(t *testing.T) string {
	t.Helper()

	status, body := c.start(t, c.forge.server.URL)
	require.Equal(t, http.StatusOK, status, "%v", body)
	u, err := url.Parse(body["authorizeUrl"].(string))
	require.NoError(t, err)
	c.forge.mu.Lock()
	c.forge.challenge = u.Query().Get("code_challenge")
	c.forge.mu.Unlock()

	return u.Query().Get("state")
}

// callback is what the browser does when the instance sends it back. It does
// not follow the redirect.
func (c *connFixture) callback(t *testing.T, query string) *http.Response {
	t.Helper()

	req, err := http.NewRequest(http.MethodGet, c.srv.URL+"/api/v1/connections/forgejo/callback?"+query, nil)
	require.NoError(t, err)
	req.AddCookie(c.cookie)
	client := testClient(t)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })

	return resp
}

func (c *connFixture) connect(t *testing.T) {
	t.Helper()

	resp := c.callback(t, "code=good-code&state="+url.QueryEscape(c.begin(t)))
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusSeeOther, resp.StatusCode)
}

func (c *connFixture) disconnect(t *testing.T) int {
	t.Helper()

	resp := doJSON(t, http.MethodDelete, c.srv.URL+"/api/v1/connections/forgejo", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode
}

func (c *connFixture) storedRows(t *testing.T) int {
	t.Helper()

	var n int
	require.NoError(t, c.db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM oauth_tokens`).Scan(&n))

	return n
}

func TestConnections_RequireASession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	for method, path := range map[string]string{
		http.MethodPost:   "/api/v1/connections/forgejo",
		http.MethodDelete: "/api/v1/connections/forgejo",
	} {
		resp := doJSON(t, method, srv.URL+path, `{}`, nil)
		_ = resp.Body.Close()
		assert.Equal(t, http.StatusUnauthorized, resp.StatusCode, method)
	}

	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/connections/forgejo/callback?code=x&state=y", "", nil)
	_ = resp.Body.Close()
	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestConnectionsStart_WithoutAnOAuthClient_Is400(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, false)
	status, _ := c.start(t, "https://git.example.com")

	assert.Equal(t, http.StatusBadRequest, status)
	assert.False(t, getSettings(t, c.srv.URL, c.cookie).ForgejoOAuthConfigured)
}

func TestConnectionsStart_RefusesURLsThatCouldCarryACredentialNamingTheField(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	for _, raw := range []string{"", "https://user:s3cret@git.example.com", "https://git.example.com/?token=abc", "ftp://git.example.com", "git.example.com"} {
		status, body := c.start(t, raw)
		assert.Equal(t, http.StatusBadRequest, status, raw)
		assert.Equal(t, "instanceUrl", body["field"], raw)
		assert.NotContains(t, body["error"], "s3cret")
	}
}

func TestConnectionsStart_AnswersTheConsentPageOnTheInstance(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	assert.True(t, getSettings(t, c.srv.URL, c.cookie).ForgejoOAuthConfigured)

	status, body := c.start(t, "https://git.example.com")
	require.Equal(t, http.StatusOK, status)
	u, err := url.Parse(body["authorizeUrl"].(string))
	require.NoError(t, err)

	assert.Equal(t, "git.example.com", u.Host)
	assert.Equal(t, connRedirect, u.Query().Get("redirect_uri"))
	assert.Equal(t, "S256", u.Query().Get("code_challenge_method"))
	assert.NotEmpty(t, u.Query().Get("state"))
}

func TestConnectionsCallback_LinksTheAccountAndNeverShowsATokenAgain(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.connect(t)

	got := getSettings(t, c.srv.URL, c.cookie)
	assert.True(t, got.ForgejoOAuthConnected)
	assert.Equal(t, "alice", got.ForgejoUsername)
	assert.Equal(t, c.forge.server.URL, got.ForgejoURL)
	assert.False(t, got.ForgejoTokenSet, "a linked account is not a pasted token")

	for _, path := range []string{"/api/v1/settings", "/api/v1/settings/summary"} {
		resp := doJSON(t, http.MethodGet, c.srv.URL+path, "", c.cookie)
		defer func() { _ = resp.Body.Close() }()
		raw := connBodyText(t, resp)
		assert.NotContains(t, raw, connAccessTok, path)
		assert.NotContains(t, raw, connRefreshTk, path)
	}

	var stored string
	require.NoError(t, c.db.QueryRowContext(t.Context(), `SELECT token FROM oauth_tokens WHERE forge = 'forgejo'`).Scan(&stored))
	assert.NotContains(t, stored, connAccessTok, "encrypted at rest")
	assert.NotContains(t, stored, connRefreshTk, "encrypted at rest")
}

func TestConnectionsCallback_RedirectsBackToTheSetupPage(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	resp := c.callback(t, "code=good-code&state="+url.QueryEscape(c.begin(t)))
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, "/setup", resp.Header.Get("Location"))
}

func TestConnectionsCallback_SendsTheBrowserBackWithACodeAndStoresNothingWhenItCannotBeTrusted(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		query func(state string) string
		code  string
	}{
		"a wrong state":           {func(string) string { return "code=good-code&state=forged" }, "invalid_state"},
		"no state":                {func(string) string { return "code=good-code" }, "invalid_state"},
		"no code":                 {func(s string) string { return "state=" + s }, "invalid_state"},
		"an error from the forge": {func(s string) string { return "error=access_denied&state=" + s }, "access_denied"},
		"a refused code":          {func(s string) string { return "code=stolen&state=" + s }, "exchange_failed"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newConnFixture(t, true)
			state := url.QueryEscape(c.begin(t))
			resp := c.callback(t, tc.query(state))
			defer func() { _ = resp.Body.Close() }()

			assert.Equal(t, http.StatusSeeOther, resp.StatusCode)
			assert.Equal(t, tc.code, setupErrorOf(t, resp))
			assert.Zero(t, c.storedRows(t), "nothing stored")
			got := getSettings(t, c.srv.URL, c.cookie)
			assert.False(t, got.ForgejoOAuthConnected)
			assert.Empty(t, got.ForgejoURL)
		})
	}
}

func TestConnectionsCallback_ADifferentVerifierThanTheChallengeIsAnExchangeFailure(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	state := c.begin(t)
	c.forge.mu.Lock()
	c.forge.challenge = "someone-elses-challenge"
	c.forge.mu.Unlock()

	resp := c.callback(t, "code=good-code&state="+url.QueryEscape(state))
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "exchange_failed", setupErrorOf(t, resp))
	assert.Zero(t, c.storedRows(t))
}

func TestConnectionsCallback_AStateCannotBeReplayed(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	state := url.QueryEscape(c.begin(t))
	first := c.callback(t, "code=good-code&state="+state)
	defer func() { _ = first.Body.Close() }()
	require.Equal(t, http.StatusSeeOther, first.StatusCode)
	require.Equal(t, http.StatusNoContent, c.disconnect(t))

	resp := c.callback(t, "code=good-code&state="+state)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "invalid_state", setupErrorOf(t, resp))
	assert.Zero(t, c.storedRows(t))
}

func TestSettingsPut_WhileConnected_RefusesAnotherForgejoURL(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.connect(t)

	status, body := putSettings(t, c.srv.URL, `{"forgejoUrl":"https://elsewhere.example.com","forgejoUsername":"alice"}`, c.cookie)

	assert.Equal(t, http.StatusBadRequest, status)
	assert.Equal(t, "forgejoUrl", body["field"])
	assert.Equal(t, c.forge.server.URL, getSettings(t, c.srv.URL, c.cookie).ForgejoURL, "the token never follows the URL to another host")

	status, _ = putSettings(t, c.srv.URL, `{"forgejoUrl":"`+c.forge.server.URL+`","forgejoUsername":"alice"}`, c.cookie)
	assert.Equal(t, http.StatusOK, status, "saving the other settings still works")
}

func TestConnectionsDelete_DeletesTheTokensAndClearsTheInstance(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.connect(t)

	require.Equal(t, http.StatusNoContent, c.disconnect(t))

	got := getSettings(t, c.srv.URL, c.cookie)
	assert.False(t, got.ForgejoOAuthConnected)
	assert.Empty(t, got.ForgejoURL)
	assert.Empty(t, got.ForgejoUsername)
	assert.Zero(t, c.storedRows(t))
	assert.Equal(t, http.StatusNoContent, c.disconnect(t), "disconnecting twice is fine")
}

func TestConnectionsDelete_RemovesThePastedTokenToo(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	status, _ := putSettings(t, c.srv.URL, `{"forgejoUrl":"`+c.forge.server.URL+`","forgejoToken":"pasted","forgejoUsername":"alice"}`, c.cookie)
	require.Equal(t, http.StatusOK, status)
	c.connect(t)

	require.Equal(t, http.StatusNoContent, c.disconnect(t))

	got := getSettings(t, c.srv.URL, c.cookie)
	assert.False(t, got.ForgejoOAuthConnected)
	assert.False(t, got.ForgejoTokenSet)
	assert.Empty(t, got.ForgejoURL)
	assert.Empty(t, got.ForgejoUsername)
}

func TestConnectionsDelete_LeavesPasskeySignInAlone(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	c.connect(t)
	require.Equal(t, http.StatusNoContent, c.disconnect(t))

	resp := doJSON(t, http.MethodGet, c.srv.URL+"/api/v1/auth/session", "", c.cookie)
	_ = resp.Body.Close()
	assert.Equal(t, http.StatusOK, resp.StatusCode)
}

func connBodyText(t *testing.T, resp *http.Response) string {
	t.Helper()
	defer func() { _ = resp.Body.Close() }()

	var sb strings.Builder
	buf := make([]byte, 4096)
	for {
		n, err := resp.Body.Read(buf)
		sb.Write(buf[:n])
		if err != nil {
			break
		}
	}

	return sb.String()
}

// Not parallel: it swaps the process-wide logger to read what the handlers log.
func TestConnections_NeverLogOrAnswerWithACodeStateSecretOrToken(t *testing.T) {
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(previous) })

	c := newConnFixture(t, true)
	state := c.begin(t)
	refused := c.callback(t, "code=stolen-code&state="+url.QueryEscape(state))
	defer func() { _ = refused.Body.Close() }()
	refusedBody := connBodyText(t, refused)
	c.connect(t)
	replayed := c.callback(t, "code=good-code&state=replayed")
	defer func() { _ = replayed.Body.Close() }()

	for _, secret := range []string{"stolen-code", "good-code", state, "client-secret", connAccessTok, connRefreshTk} {
		assert.NotContains(t, logs.String(), secret, "log")
		assert.NotContains(t, refusedBody, secret, "answer")
	}
}

func TestConnectionsCallback_ADifferentInstanceThanAPastedTokensClearsTheToken(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	status, _ := putSettings(t, c.srv.URL, `{"forgejoUrl":"https://other.example.com","forgejoToken":"pasted-for-other","forgejoUsername":"bob"}`, c.cookie)
	require.Equal(t, http.StatusOK, status)

	c.connect(t)

	got := getSettings(t, c.srv.URL, c.cookie)
	assert.Equal(t, c.forge.server.URL, got.ForgejoURL)
	assert.False(t, got.ForgejoTokenSet, "a token issued for another host is not paired with this one")
	require.Equal(t, http.StatusNoContent, c.disconnect(t))
	after := getSettings(t, c.srv.URL, c.cookie)
	assert.False(t, after.ForgejoTokenSet)
	assert.Empty(t, after.ForgejoURL)
}

func TestConnectionsCallback_ThePastedTokenForTheSameInstanceStays(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	status, _ := putSettings(t, c.srv.URL, `{"forgejoUrl":"`+c.forge.server.URL+`/","forgejoToken":"pasted","forgejoUsername":"alice"}`, c.cookie)
	require.Equal(t, http.StatusOK, status)

	c.connect(t)

	assert.True(t, getSettings(t, c.srv.URL, c.cookie).ForgejoTokenSet)
}

func TestConnections_StartAndCallbackAreNeverCached(t *testing.T) {
	t.Parallel()

	c := newConnFixture(t, true)
	started := doJSON(t, http.MethodPost, c.srv.URL+"/api/v1/connections/forgejo", `{"instanceUrl":"`+c.forge.server.URL+`"}`, c.cookie)
	defer func() { _ = started.Body.Close() }()
	assert.Equal(t, "no-store", started.Header.Get("Cache-Control"), "start")

	refused := c.callback(t, "code=x&state=forged")
	defer func() { _ = refused.Body.Close() }()
	assert.Equal(t, "no-store", refused.Header.Get("Cache-Control"), "a refused callback")

	state := c.begin(t)
	linked := c.callback(t, "code=good-code&state="+url.QueryEscape(state))
	defer func() { _ = linked.Body.Close() }()
	assert.Equal(t, "no-store", linked.Header.Get("Cache-Control"), "a linked callback")
}
