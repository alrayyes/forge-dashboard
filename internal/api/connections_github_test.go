package api_test

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	ghConnRedirect = testOrigin + "/api/v1/connections/github/callback"
	ghAccessTok    = "ghu_ACCESS-SECRET-1"
	ghRefreshTok   = "ghr_REFRESH-SECRET-1"
)

// fakeGitHubHost serves GitHub's token endpoint and GET /user.
type fakeGitHubHost struct {
	server    *httptest.Server
	mu        sync.Mutex
	challenge string
	grants    int
	grantCode int
	grantRaw  string      // when set, the grant call's whole answer, byte for byte
	exchanges int         // codes exchanged, so each sign-in gets its own pair
	down      atomic.Bool // set by hangUp

	// When set, the token endpoint or GET /user answers that status, or drops
	// the request unanswered for -1.
	tokenStatus atomic.Int32
	userStatus  atomic.Int32

	// Set by a test to hold a request half way through.
	holdExchange      atomic.Pointer[hold]
	holdInstallations atomic.Pointer[hold]
	holdGrant         atomic.Pointer[hold]

	// Under mu. installations replaces the default two once lists is called,
	// and installationsCode makes the list answer that status instead.
	installations     []map[string]any
	installationsCode int
}

// lists sets what GET /user/installations answers from now on: a status other
// than 0 in place of the list, or the given installations.
func (f *fakeGitHubHost) lists(code int, installations ...map[string]any) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.installationsCode = code
	f.installations = append([]map[string]any{}, installations...)
}

func ghInstallation(id int64, login string) map[string]any {
	return map[string]any{"id": id, "account": map[string]string{"login": login}}
}

// hangUp makes the fake drop every request unanswered, as an unreachable GitHub
// would. It keeps the port: a closed server's port can be taken by a parallel
// test's server, which would then answer (#5129).
func (f *fakeGitHubHost) hangUp() { f.down.Store(true) }

// writeRaw takes the connection over and answers with exactly these bytes.
func writeRaw(w http.ResponseWriter, answer string) {
	conn, buf, err := http.NewResponseController(w).Hijack()
	if err != nil {
		panic(err)
	}
	defer func() { _ = conn.Close() }()
	_, _ = buf.WriteString(answer)
	_ = buf.Flush()
}

// failing serves next, unless a status is set: then it answers that, or drops
// the request unanswered for -1.
func failing(status *atomic.Int32, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		switch code := status.Load(); code {
		case 0:
			next(w, r)
		case -1:
			panic(http.ErrAbortHandler)
		default:
			w.WriteHeader(int(code))
		}
	}
}

// grant answers DELETE /applications/{client_id}/grant.
func (f *fakeGitHubHost) grant(w http.ResponseWriter, r *http.Request) {
	// Read first, so closing a raw answer doesn't reset the connection.
	_, _ = io.Copy(io.Discard, r.Body)
	f.holdGrant.Load().wait()
	f.mu.Lock()
	defer f.mu.Unlock()
	f.grants++
	if f.grantRaw != "" {
		writeRaw(w, f.grantRaw)

		return
	}
	if f.grantCode != 0 {
		w.WriteHeader(f.grantCode)

		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func newFakeGitHubHost(t *testing.T) *fakeGitHubHost {
	t.Helper()

	f := &fakeGitHubHost{}
	mux := http.NewServeMux()
	mux.HandleFunc("/login/oauth/access_token", failing(&f.tokenStatus, func(w http.ResponseWriter, r *http.Request) {
		f.holdExchange.Load().wait()
		_ = r.ParseForm()
		f.mu.Lock()
		defer f.mu.Unlock()

		sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
		if r.PostForm.Get("code") != "good-code" ||
			r.PostForm.Get("redirect_uri") != ghConnRedirect ||
			base64.RawURLEncoding.EncodeToString(sum[:]) != f.challenge {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]string{
				"error":             "bad_verification_code",
				"error_description": "denied " + r.PostForm.Get("code") + " " + r.PostForm.Get("client_secret") + " " + r.PostForm.Get("code_verifier"),
			})

			return
		}
		f.exchanges++
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token": pairToken(ghAccessTok, f.exchanges), "refresh_token": pairToken(ghRefreshTok, f.exchanges), "token_type": "bearer",
			"expires_in": 28800, "refresh_token_expires_in": 15811200,
		})
	}))
	mux.HandleFunc("/applications/gh-id/grant", f.grant)
	mux.HandleFunc("/user", failing(&f.userStatus, func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer "+strings.TrimSuffix(ghAccessTok, "1")) {
			http.Error(w, "no", http.StatusUnauthorized)

			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"login": "octocat", "id": 1001})
	}))
	mux.HandleFunc("/user/installations", func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer "+strings.TrimSuffix(ghAccessTok, "1")) {
			http.Error(w, "no", http.StatusUnauthorized)

			return
		}
		f.holdInstallations.Load().wait()
		f.mu.Lock()
		code, listed := f.installationsCode, f.installations
		f.mu.Unlock()

		if code != 0 {
			w.WriteHeader(code)

			return
		}
		if listed == nil {
			listed = []map[string]any{ghInstallation(100, "octocat"), ghInstallation(200, "acme-org")}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"total_count": len(listed), "installations": listed})
	})
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if f.down.Load() {
			panic(http.ErrAbortHandler)
		}
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(f.server.Close)

	return f
}

type ghConnFixture struct {
	srv    *httptest.Server
	cookie *http.Cookie
	gh     *fakeGitHubHost
	db     *sql.DB
	builds *atomic.Int32
	built  *atomic.Pointer[settingspkg.Credentials] // what the last build was given
	store  *settingspkg.Store
}

func newGHConnFixture(t *testing.T, configured bool, opts ...func(*api.Deps)) *ghConnFixture {
	t.Helper()

	return newGHConnFixtureWithSources(t, configured, nil, opts...)
}

// newGHConnFixtureWithSources is newGHConnFixture whose every build reads from
// sources.
func newGHConnFixtureWithSources(t *testing.T, configured bool, sources []dashboard.Source, opts ...func(*api.Deps)) *ghConnFixture {
	t.Helper()

	gh := newFakeGitHubHost(t)
	builds := &atomic.Int32{}
	built := &atomic.Pointer[settingspkg.Credentials]{}
	var store *settingspkg.Store
	srv, _, _, _, db, _ := newTestServerWithDatabase(t, func(creds settingspkg.Credentials) []dashboard.Source {
		built.Store(&creds)
		builds.Add(1)

		return sources
	}, false, 0,
		func(d *api.Deps) {
			for _, opt := range opts {
				opt(d)
			}
			store = d.SettingsStore
			if configured {
				d.GitHubOAuth = oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", ghConnRedirect, d.SettingsStore,
					oauth.GitHubURLs{Web: gh.server.URL, API: gh.server.URL})
			}
		})
	cookie, _, _ := registerViaRealCeremony(t, srv)

	return &ghConnFixture{srv: srv, cookie: cookie, gh: gh, db: db, builds: builds, built: built, store: store}
}

func (c *ghConnFixture) start(t *testing.T) (int, map[string]any, http.Header) {
	t.Helper()

	resp := doJSON(t, http.MethodPost, c.srv.URL+"/api/v1/connections/github", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()
	var body map[string]any
	_ = readJSON(resp, &body)

	return resp.StatusCode, body, resp.Header
}

func (c *ghConnFixture) begin(t *testing.T) string {
	t.Helper()

	status, body, _ := c.start(t)
	require.Equal(t, http.StatusOK, status, "%v", body)
	u, err := url.Parse(body["authorizeUrl"].(string))
	require.NoError(t, err)
	c.gh.mu.Lock()
	c.gh.challenge = u.Query().Get("code_challenge")
	c.gh.mu.Unlock()

	return u.Query().Get("state")
}

func (c *ghConnFixture) callback(t *testing.T, query string) *http.Response {
	t.Helper()

	req, err := http.NewRequest(http.MethodGet, c.srv.URL+"/api/v1/connections/github/callback?"+query, nil)
	require.NoError(t, err)
	req.AddCookie(c.cookie)
	client := testClient(t)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })

	return resp
}

// connect links the account and leaves no installation saved, as for one signed
// in before the App was installed.
func (c *ghConnFixture) connect(t *testing.T) {
	t.Helper()

	resp := c.callback(t, "code=good-code&state="+url.QueryEscape(c.begin(t)))
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusSeeOther, resp.StatusCode)
	_, err := c.db.ExecContext(t.Context(), `DELETE FROM github_app_installations`)
	require.NoError(t, err)
}

func (c *ghConnFixture) rows(t *testing.T) int {
	t.Helper()

	var n int
	require.NoError(t, c.db.QueryRowContext(t.Context(), `SELECT COUNT(*) FROM oauth_tokens WHERE forge = 'github'`).Scan(&n))

	return n
}

func TestGitHubConnections_RequireASession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	for method, path := range map[string]string{
		http.MethodPost:   "/api/v1/connections/github",
		http.MethodDelete: "/api/v1/connections/github",
	} {
		resp := doJSON(t, method, srv.URL+path, ``, nil)
		_ = resp.Body.Close()
		assert.Equal(t, http.StatusUnauthorized, resp.StatusCode, method)
	}
}

func TestGitHubConnectionsStart_WithoutAnOAuthClient_Is400(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, false)
	status, _, _ := c.start(t)

	assert.Equal(t, http.StatusBadRequest, status)
	assert.False(t, getSettings(t, c.srv.URL, c.cookie).GitHubOAuthConfigured)
}

func TestGitHubConnectionsStart_AnswersTheConsentPageWithPKCEAndNoStore(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	status, body, header := c.start(t)

	require.Equal(t, http.StatusOK, status)
	u, err := url.Parse(body["authorizeUrl"].(string))
	require.NoError(t, err)
	assert.Equal(t, "S256", u.Query().Get("code_challenge_method"))
	assert.Equal(t, ghConnRedirect, u.Query().Get("redirect_uri"))
	assert.Equal(t, "no-store", header.Get("Cache-Control"))
	assert.True(t, getSettings(t, c.srv.URL, c.cookie).GitHubOAuthConfigured)
}

func TestGitHubConnectionsCallback_LinksTheAccountAndNeverShowsATokenAgain(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)

	assert.True(t, getSettings(t, c.srv.URL, c.cookie).GitHubOAuthConnected)
	for _, path := range []string{"/api/v1/settings", "/api/v1/settings/summary"} {
		resp := doJSON(t, http.MethodGet, c.srv.URL+path, "", c.cookie)
		defer func() { _ = resp.Body.Close() }()
		raw := connBodyText(t, resp)
		assert.NotContains(t, raw, ghAccessTok, path)
		assert.NotContains(t, raw, ghRefreshTok, path)
		assert.Contains(t, raw, `"githubOAuthConnected":true`, path)
	}

	var stored string
	require.NoError(t, c.db.QueryRowContext(t.Context(), `SELECT token FROM oauth_tokens WHERE forge = 'github'`).Scan(&stored))
	assert.NotContains(t, stored, ghAccessTok, "encrypted at rest")
	assert.NotContains(t, stored, ghRefreshTok, "encrypted at rest")
}

func TestGitHubConnectionsSettings_ReportTheLinkedLoginAndNeverAToken(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	assert.Empty(t, getSettings(t, c.srv.URL, c.cookie).GitHubLogin, "no account linked yet")

	c.connect(t)

	assert.Equal(t, "octocat", getSettings(t, c.srv.URL, c.cookie).GitHubLogin)
	for _, path := range []string{"/api/v1/settings", "/api/v1/settings/summary"} {
		resp := doJSON(t, http.MethodGet, c.srv.URL+path, "", c.cookie)
		defer func() { _ = resp.Body.Close() }()
		raw := connBodyText(t, resp)
		assert.Contains(t, raw, `"githubLogin":"octocat"`, path)
		assert.NotContains(t, raw, ghAccessTok, path)
	}
}

func TestGitHubConnectionsCallback_RedirectsBackToTheSetupPageAndIsNeverCached(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	resp := c.callback(t, "code=good-code&state="+url.QueryEscape(c.begin(t)))
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, "/setup", resp.Header.Get("Location"))
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))

	refused := c.callback(t, "code=x&state=forged")
	defer func() { _ = refused.Body.Close() }()
	assert.Equal(t, "no-store", refused.Header.Get("Cache-Control"))
}

func TestGitHubConnectionsCallback_SendsTheBrowserBackWithACodeAndStoresNothingWhenItCannotBeTrusted(t *testing.T) {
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

			c := newGHConnFixture(t, true)
			resp := c.callback(t, tc.query(url.QueryEscape(c.begin(t))))
			defer func() { _ = resp.Body.Close() }()

			assert.Equal(t, http.StatusSeeOther, resp.StatusCode)
			assert.Equal(t, tc.code, setupErrorOf(t, resp))
			assert.Zero(t, c.rows(t))
			assert.False(t, getSettings(t, c.srv.URL, c.cookie).GitHubOAuthConnected)
		})
	}
}

func TestGitHubConnectionsCallback_AStateCannotBeReplayedAndAVerifierMustMatch(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	state := url.QueryEscape(c.begin(t))
	first := c.callback(t, "code=good-code&state="+state)
	defer func() { _ = first.Body.Close() }()
	require.Equal(t, http.StatusSeeOther, first.StatusCode)
	require.Equal(t, http.StatusNoContent, ghDisconnect(t, c))

	replay := c.callback(t, "code=good-code&state="+state)
	defer func() { _ = replay.Body.Close() }()
	assert.Equal(t, "invalid_state", setupErrorOf(t, replay))

	other := c.begin(t)
	c.gh.mu.Lock()
	c.gh.challenge = "someone-elses-challenge"
	c.gh.mu.Unlock()
	wrong := c.callback(t, "code=good-code&state="+url.QueryEscape(other))
	defer func() { _ = wrong.Body.Close() }()
	assert.Equal(t, "exchange_failed", setupErrorOf(t, wrong))
	assert.Zero(t, c.rows(t))
}

func ghDisconnect(t *testing.T, c *ghConnFixture) int {
	t.Helper()

	resp := doJSON(t, http.MethodDelete, c.srv.URL+"/api/v1/connections/github", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode
}

func TestGitHubConnectionsDelete_DeletesThePairAndLeavesForgejoAlone(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)
	resp := doJSON(t, http.MethodPut, c.srv.URL+"/api/v1/settings", `{"githubUsername":"octocat","forgejoUrl":"https://git.example.com","forgejoUsername":"alice"}`, c.cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	assert.Equal(t, http.StatusNoContent, ghDisconnect(t, c))

	got := getSettings(t, c.srv.URL, c.cookie)
	assert.False(t, got.GitHubOAuthConnected)
	assert.Empty(t, got.GitHubUsername)
	assert.Equal(t, "https://git.example.com", got.ForgejoURL)
	assert.Equal(t, "alice", got.ForgejoUsername)
	assert.Zero(t, c.rows(t))
	assert.Equal(t, http.StatusNoContent, ghDisconnect(t, c), "nothing to disconnect is still fine")
}

func TestGitHubConnectionsDelete_RevokesTheGrantAtGitHub(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)

	assert.Equal(t, http.StatusNoContent, ghDisconnect(t, c))

	c.gh.mu.Lock()
	defer c.gh.mu.Unlock()
	assert.Equal(t, 1, c.gh.grants)
}

func TestGitHubConnectionsDelete_WhenGitHubRefusesStillDisconnectsAndSaysTheGrantIsNotRevoked(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)
	c.gh.mu.Lock()
	c.gh.grantCode = http.StatusInternalServerError
	c.gh.mu.Unlock()

	resp := doJSON(t, http.MethodDelete, c.srv.URL+"/api/v1/connections/github", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()
	var body map[string]any
	require.NoError(t, readJSON(resp, &body))

	assert.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, false, body["revoked"])
	assert.NotContains(t, body["message"], ghAccessTok)
	assert.Zero(t, c.rows(t))
	assert.False(t, getSettings(t, c.srv.URL, c.cookie).GitHubOAuthConnected)
}

func TestGitHubConnectionsDelete_WorksWithNoClientConfiguredAnyMore(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, false)
	_, err := c.db.ExecContext(t.Context(), `INSERT INTO oauth_tokens (forge, token, updated_at) VALUES ('github', 'x', CURRENT_TIMESTAMP)`)
	require.NoError(t, err)

	assert.Equal(t, http.StatusNoContent, ghDisconnect(t, c))
	assert.Zero(t, c.rows(t))
}

// Not parallel: it swaps the process-wide logger to read what the handlers log.
func TestGitHubConnections_NeverLogOrAnswerWithACodeStateSecretOrToken(t *testing.T) {
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(previous) })

	c := newGHConnFixture(t, true)
	state := c.begin(t)
	refused := c.callback(t, "code=stolen-code&state="+url.QueryEscape(state))
	defer func() { _ = refused.Body.Close() }()
	refusedBody := connBodyText(t, refused)
	c.connect(t)

	for _, secret := range []string{"stolen-code", "good-code", state, "gh-secret", ghAccessTok, ghRefreshTok} {
		assert.NotContains(t, logs.String(), secret, "log")
		assert.NotContains(t, refusedBody, secret, "answer")
	}
}

// Not parallel: it swaps the process-wide logger to read what the handlers log.
func TestGitHubConnectionsDelete_LogsWhyTheRevocationFailedAndNoSecret(t *testing.T) {
	tests := map[string]struct {
		code       int
		raw        string
		opts       []func(*api.Deps)
		wantStatus int
		want       string
	}{
		"GitHub refuses": {code: http.StatusInternalServerError, wantStatus: http.StatusOK, want: "status 500"},
		"a broken answer echoes what was sent": {
			raw:        "HTTP/1.1 " + ghAccessTok + ".gh-secret\r\n\r\n",
			wantStatus: http.StatusOK, want: "malformed answer",
		},
		// The removal's error answers the request, and the revocation's reason
		// still has to reach the log.
		"the removal fails too": {
			code:       http.StatusInternalServerError,
			opts:       []func(*api.Deps){func(d *api.Deps) { d.DisconnectTimeout = time.Nanosecond }},
			wantStatus: http.StatusInternalServerError, want: "status 500",
		},
	}

	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			var logs bytes.Buffer
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
			t.Cleanup(func() { slog.SetDefault(previous) })

			c := newGHConnFixture(t, true, tc.opts...)
			c.connect(t)
			c.gh.mu.Lock()
			c.gh.grantCode, c.gh.grantRaw = tc.code, tc.raw
			c.gh.mu.Unlock()

			require.Equal(t, tc.wantStatus, ghDisconnect(t, c))

			assert.Contains(t, logs.String(), "github disconnect")
			assert.Contains(t, logs.String(), tc.want)
			for _, secret := range []string{"good-code", "gh-secret", ghAccessTok, ghRefreshTok} {
				assert.NotContains(t, logs.String(), secret)
			}
		})
	}
}

func TestGitHubConnections_LinkingRebuildsTheRunningSources(t *testing.T) {
	c := newGHConnFixture(t, true)
	before := c.builds.Load()

	c.connect(t)

	assert.Greater(t, c.builds.Load(), before)
}

func TestGitHubConnections_DisconnectingRebuildsTheRunningSources(t *testing.T) {
	c := newGHConnFixture(t, true)
	c.connect(t)
	before := c.builds.Load()

	resp := doJSON(t, http.MethodDelete, c.srv.URL+"/api/v1/connections/github", "", c.cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	assert.Greater(t, c.builds.Load(), before)
}

func TestGitHubConnections_DisconnectingWithoutAConfirmedRevocationStillRebuildsTheRunningSources(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)
	c.gh.mu.Lock()
	c.gh.grantCode = http.StatusInternalServerError
	c.gh.mu.Unlock()
	before := c.builds.Load()

	resp := doJSON(t, http.MethodDelete, c.srv.URL+"/api/v1/connections/github", "", c.cookie)
	_ = resp.Body.Close()

	assert.Greater(t, c.builds.Load(), before)
}
