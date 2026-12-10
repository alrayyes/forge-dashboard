package api_test

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	authpkg "github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/descope/virtualwebauthn"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

const (
	testRPID      = "localhost"
	testOrigin    = "http://localhost"
	testAdmin     = "admin"
	testUser      = "ryan"
	testOwner     = "owner"
	testOtherUser = "alex"
	testDisplay   = "Ryan"
	testVersion   = "0.99.0-test"

	// Fast enough that require.Eventually in these tests doesn't have to
	// wait long, slow enough not to burn CPU spinning between assertions.
	testRefreshInterval = 10 * time.Millisecond
)

// noSources is the default Deps.BuildSources for tests that don't care
// about real forge data — most of this file, which is about the auth and
// settings plumbing, not internal/github or internal/forgejo (each tested
// in its own package).
func noSources(settingspkg.Credentials) []dashboard.Source { return nil }

func newTestServer(tb testing.TB) *httptest.Server {
	tb.Helper()

	return newTestServerWithSources(tb, noSources)
}

func newTestServerWithSources(tb testing.TB, buildSources func(settingspkg.Credentials) []dashboard.Source) *httptest.Server {
	tb.Helper()
	srv, _, _ := newTestServerWithSourcesAndService(tb, buildSources)

	return srv
}

// newTestServerWithSourcesAndService is newTestServerWithSources plus
// the *dashboard.Service itself — for a test that needs to simulate a
// process restart (service.Stop(), which cancels every running loop and
// clears it, the same effect on Service state a real restart has)
// without tearing down the rest of the server — and the *auth.Store,
// for a test that needs to seed state (like a request-log row) with no
// HTTP endpoint of its own to create one through.
func newTestServerWithSourcesAndService(tb testing.TB, buildSources func(settingspkg.Credentials) []dashboard.Source) (*httptest.Server, *dashboard.Service, *authpkg.Store) {
	tb.Helper()

	return newTestServerWithAutoMerge(tb, buildSources, false)
}

// newTestServerWithAutoMerge is newTestServerWithSourcesAndService with the
// auto-merge hook switched on, as main.go does: it merges armed Forgejo pull
// requests and cancels an armed auto-merge on one that went empty (#1375). Off
// elsewhere, since it reads the armed set on every refresh.
func newTestServerWithAutoMerge(tb testing.TB, buildSources func(settingspkg.Credentials) []dashboard.Source, autoMerge bool) (*httptest.Server, *dashboard.Service, *authpkg.Store) {
	tb.Helper()

	return newTestServerWithFirstLoadWait(tb, buildSources, autoMerge, 0)
}

// newTestServerWithFirstLoadWait is newTestServerWithAutoMerge with the time a
// read waits for a user's first refresh set (zero keeps the default). A test
// holding a refresh open needs it short, or its read blocks for the default.
func newTestServerWithFirstLoadWait(tb testing.TB, buildSources func(settingspkg.Credentials) []dashboard.Source, autoMerge bool, firstLoadWait time.Duration) (*httptest.Server, *dashboard.Service, *authpkg.Store) {
	tb.Helper()
	srv, service, authStore, _ := newTestServerWithSettingsStore(tb, buildSources, autoMerge, firstLoadWait)

	return srv, service, authStore
}

// newTestServerWithSettingsStore is newTestServerWithFirstLoadWait plus the
// *settings.Store, for a test that asserts what the store holds after a call
// (say, that a read created no webhook credentials). opts adjust the Deps before the mux is built.
func newTestServerWithSettingsStore(tb testing.TB, buildSources func(settingspkg.Credentials) []dashboard.Source, autoMerge bool, firstLoadWait time.Duration, opts ...func(*api.Deps)) (*httptest.Server, *dashboard.Service, *authpkg.Store, *settingspkg.Store) {
	tb.Helper()
	srv, service, authStore, settingsStore, _, _ := newTestServerWithDatabase(tb, buildSources, autoMerge, firstLoadWait, opts...)

	return srv, service, authStore, settingsStore
}

// newTestServerWithDatabase is newTestServerWithSettingsStore plus the open
// database and the path of its file, for a test that runs something against
// the database the server is serving, like the single-user cleanup.
func newTestServerWithDatabase(tb testing.TB, buildSources func(settingspkg.Credentials) []dashboard.Source, autoMerge bool, firstLoadWait time.Duration, opts ...func(*api.Deps)) (*httptest.Server, *dashboard.Service, *authpkg.Store, *settingspkg.Store, *sql.DB, string) {
	tb.Helper()

	dbPath := filepath.Join(tb.TempDir(), "app.db")
	require.NoError(tb, os.WriteFile(dbPath, migratedDatabaseTemplate(tb), 0o600))
	db, err := sql.Open("sqlite", dbdsn.For(dbPath))
	require.NoError(tb, err)
	tb.Cleanup(func() { _ = db.Close() })

	authStore := authpkg.NewStore(db)

	wa, err := webauthn.New(&webauthn.Config{
		RPID:          testRPID,
		RPDisplayName: "Forge Board Test",
		RPOrigins:     []string{testOrigin},
	})
	require.NoError(tb, err)
	authService := authpkg.NewService(wa, authStore)

	cipher, err := settingspkg.NewCipher(testEncryptionKey(tb))
	require.NoError(tb, err)
	settingsStore := settingspkg.NewStore(db, cipher)

	service := dashboard.NewService(testRefreshInterval)
	if autoMerge {
		service.SetAutoMergeStore(settingsStore)
	}
	tb.Cleanup(service.Stop)

	appCtx, cancel := context.WithCancel(context.Background())
	tb.Cleanup(cancel)

	deps := api.Deps{
		Version:       testVersion,
		AuthService:   authService,
		AuthStore:     authStore,
		SettingsStore: settingsStore,
		Service:       service,
		BuildSources:  buildSources,
		AppContext:    appCtx,

		FirstLoadWait: firstLoadWait,
	}
	for _, opt := range opts {
		opt(&deps)
	}
	mux := api.NewMux(deps)
	srv := httptest.NewServer(mux)
	tb.Cleanup(srv.Close)
	testStores.Store(srv.URL, authStore)
	testSettingsStores.Store(srv.URL, settingsStore)
	tb.Cleanup(func() { testStores.Delete(srv.URL) })
	tb.Cleanup(func() { testSettingsStores.Delete(srv.URL) })

	return srv, service, authStore, settingsStore, db, dbPath
}

var (
	templateOnce  sync.Once
	templateBytes []byte
	templateErr   error
)

// migratedDatabaseTemplate returns the bytes of a database with the auth and
// settings schemas applied, built once per test binary. Every test server
// writes its own copy to its own file, so the schema work (about 45ms a
// database under -race) is paid once while no test shares any state: the
// template holds the schema and nothing else.
func migratedDatabaseTemplate(tb testing.TB) []byte {
	tb.Helper()
	templateOnce.Do(func() {
		templateBytes, templateErr = buildDatabaseTemplate()
		if templateErr == nil {
			templateErr = checkDatabaseTemplate(templateBytes)
		}
	})
	require.NoError(tb, templateErr)

	return templateBytes
}

// checkDatabaseTemplate rejects a template that would hand every test a
// database without its schema. It looks for two tables from each store.
func checkDatabaseTemplate(data []byte) error {
	dir, err := os.MkdirTemp("", "api-test-template-check-")
	if err != nil {
		return fmt.Errorf("make template check dir: %w", err)
	}
	defer func() { _ = os.RemoveAll(dir) }()

	path := filepath.Join(dir, "template.db")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return fmt.Errorf("write template copy: %w", err)
	}
	db, err := sql.Open("sqlite", dbdsn.For(path))
	if err != nil {
		return fmt.Errorf("open template copy: %w", err)
	}
	defer func() { _ = db.Close() }()

	for _, table := range []string{"users", "sessions", "settings", "github_app"} {
		var count int
		err := db.QueryRowContext(context.Background(),
			"SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?", table).Scan(&count)
		if err != nil {
			return fmt.Errorf("migrated database template is unreadable: %w", err)
		}
		if count == 0 {
			return fmt.Errorf("migrated database template lacks table %q", table)
		}
	}

	return nil
}

func buildDatabaseTemplate() ([]byte, error) {
	dir, err := os.MkdirTemp("", "api-test-template-")
	if err != nil {
		return nil, fmt.Errorf("make template dir: %w", err)
	}
	defer func() { _ = os.RemoveAll(dir) }()

	path := filepath.Join(dir, "template.db")
	db, err := sql.Open("sqlite", dbdsn.For(path))
	if err != nil {
		return nil, fmt.Errorf("open template database: %w", err)
	}
	// The cipher is only used to read and write values, never by Init.
	cipher, err := settingspkg.NewCipher(base64.StdEncoding.EncodeToString(make([]byte, 32)))
	if err != nil {
		_ = db.Close()

		return nil, fmt.Errorf("template cipher: %w", err)
	}
	ctx := context.Background()
	if err := authpkg.NewStore(db).Init(ctx); err != nil {
		_ = db.Close()

		return nil, fmt.Errorf("init auth schema: %w", err)
	}
	if err := settingspkg.NewStore(db, cipher).Init(ctx); err != nil {
		_ = db.Close()

		return nil, fmt.Errorf("init settings schema: %w", err)
	}
	// Closing the last connection checkpoints the WAL into the main file.
	if err := db.Close(); err != nil {
		return nil, fmt.Errorf("close template database: %w", err)
	}
	data, err := os.ReadFile(path) //nolint:gosec // G304: a path this function just made
	if err != nil {
		return nil, fmt.Errorf("read template database: %w", err)
	}

	return data, nil
}

func testEncryptionKey(tb testing.TB) string {
	tb.Helper()
	key := make([]byte, 32)
	_, err := rand.Read(key)
	require.NoError(tb, err)

	return base64.StdEncoding.EncodeToString(key)
}

// registerViaRealCeremony drives a full registration through the actual
// HTTP handlers using a virtual WebAuthn authenticator (real crypto, real
// attestation — not a mock of forge-dashboard's own code) and returns the
// session cookie the server issued.
func registerViaRealCeremony(tb testing.TB, srv *httptest.Server) (*http.Cookie, virtualwebauthn.Credential, virtualwebauthn.Authenticator) {
	tb.Helper()

	cookie, cred, authenticator, _ := registerViaRealCeremonyBody(tb, srv)

	return cookie, cred, authenticator
}

// registerViaRealCeremonyBody is registerViaRealCeremony that also returns the
// body register/finish answered with.
func registerViaRealCeremonyBody(tb testing.TB, srv *httptest.Server) (*http.Cookie, virtualwebauthn.Credential, virtualwebauthn.Authenticator, string) {
	tb.Helper()

	rp := virtualwebauthn.RelyingParty{Name: "Forge Board Test", ID: testRPID, Origin: testOrigin}
	authenticator := virtualwebauthn.NewAuthenticator()
	cred := virtualwebauthn.NewCredential(virtualwebauthn.KeyTypeEC2)

	beginResp, err := testClient(tb).Post(srv.URL+"/api/v1/auth/register/begin", "application/json", nil)
	require.NoError(tb, err)
	defer func() { _ = beginResp.Body.Close() }()
	require.Equal(tb, http.StatusOK, beginResp.StatusCode)

	optionsJSON, err := io.ReadAll(beginResp.Body)
	require.NoError(tb, err)

	attestationOptions, err := virtualwebauthn.ParseAttestationOptions(string(optionsJSON))
	require.NoError(tb, err)
	require.NotNil(tb, attestationOptions)

	attestationResponse := virtualwebauthn.CreateAttestationResponse(rp, authenticator, cred, *attestationOptions)

	finishResp, err := testClient(tb).Post(
		srv.URL+"/api/v1/auth/register/finish",
		"application/json",
		strings.NewReader(attestationResponse),
	)
	require.NoError(tb, err)
	defer func() { _ = finishResp.Body.Close() }()
	finishBody := readAll(tb, finishResp)
	require.Equal(tb, http.StatusOK, finishResp.StatusCode, "register/finish body: %s", finishBody)

	// A discoverable login has no allowCredentials list to narrow by, so the
	// authenticator answers with the user handle it stored at registration:
	// the user ID the server put in the creation options.
	authenticator.Options.UserHandle = []byte(attestationOptions.UserID)
	authenticator.AddCredential(cred)

	for _, c := range finishResp.Cookies() {
		if c.Name == authpkg.CookieName {
			return c, cred, authenticator, finishBody
		}
	}
	tb.Fatal("no session cookie set by register/finish")

	return nil, cred, authenticator, ""
}

// testStores maps a test server's URL to its auth store, so a test of owner-only
// access can add a second user the way no public flow can any more:
// registration closes once the first user holds a passkey.
var testStores sync.Map

// testSettingsStores maps a test server's URL to its settings store, so a test
// can read the webhook token and secret from where the receivers read them:
// the settings payload no longer carries either.
var testSettingsStores sync.Map

// storedWebhookCredentials returns the webhook token and secret the server at
// srvURL holds in its store. A settings read provisions them first.
func storedWebhookCredentials(tb testing.TB, srvURL string) (token, secret string) {
	tb.Helper()
	store, ok := testSettingsStores.Load(srvURL)
	require.True(tb, ok, "no settings store registered for %s", srvURL)
	creds, err := store.(*settingspkg.Store).Get(tb.Context())
	require.NoError(tb, err)
	require.NotEmpty(tb, creds.WebhookToken)
	require.NotEmpty(tb, creds.WebhookSecret)

	return creds.WebhookToken, creds.WebhookSecret
}

func readAll(tb testing.TB, resp *http.Response) string {
	tb.Helper()
	b, err := io.ReadAll(resp.Body)
	require.NoError(tb, err)

	return string(b)
}

func TestPasskeyRegistrationAndLogin_RealWebAuthnCeremony(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)

	sessionCookie, cred, authenticator := registerViaRealCeremony(t, srv)
	require.NotEmpty(t, sessionCookie.Value)

	t.Run("the session from registration reaches the protected dashboard", func(t *testing.T) {
		req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/v1/dashboard", nil)
		require.NoError(t, err)
		req.AddCookie(sessionCookie)

		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()
		assert.Equal(t, http.StatusOK, resp.StatusCode)
	})

	t.Run("the dashboard refuses a request with no session at all", func(t *testing.T) {
		resp, err := testClient(t).Get(srv.URL + "/api/v1/dashboard")
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()
		assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
	})

	t.Run("logging in again with the same passkey issues a new working session", func(t *testing.T) {
		rp := virtualwebauthn.RelyingParty{Name: "Forge Board Test", ID: testRPID, Origin: testOrigin}

		beginResp, err := testClient(t).Post(srv.URL+"/api/v1/auth/login/begin", "application/json", nil)
		require.NoError(t, err)
		defer func() { _ = beginResp.Body.Close() }()
		require.Equal(t, http.StatusOK, beginResp.StatusCode)

		optionsJSON, err := io.ReadAll(beginResp.Body)
		require.NoError(t, err)

		assertionOptions, err := virtualwebauthn.ParseAssertionOptions(string(optionsJSON))
		require.NoError(t, err)

		assertionResponse := virtualwebauthn.CreateAssertionResponse(rp, authenticator, cred, *assertionOptions)

		finishResp, err := testClient(t).Post(
			srv.URL+"/api/v1/auth/login/finish",
			"application/json",
			strings.NewReader(assertionResponse),
		)
		require.NoError(t, err)
		defer func() { _ = finishResp.Body.Close() }()
		require.Equal(t, http.StatusOK, finishResp.StatusCode, "login/finish body: %s", readAll(t, finishResp))

		var loginCookie *http.Cookie
		for _, c := range finishResp.Cookies() {
			if c.Name == authpkg.CookieName {
				loginCookie = c
			}
		}
		require.NotNil(t, loginCookie)

		req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/v1/auth/session", nil)
		require.NoError(t, err)
		req.AddCookie(loginCookie)
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()
		assert.Equal(t, http.StatusOK, resp.StatusCode)
	})
}

func TestLogout_ClearsTheSession(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	req, err := http.NewRequest(http.MethodPost, srv.URL+"/api/v1/auth/logout", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	req2, err := http.NewRequest(http.MethodGet, srv.URL+"/api/v1/dashboard", nil)
	require.NoError(t, err)
	req2.AddCookie(sessionCookie)
	resp2, err := testClient(t).Do(req2)
	require.NoError(t, err)
	defer func() { _ = resp2.Body.Close() }()
	assert.Equal(t, http.StatusUnauthorized, resp2.StatusCode)
}

// An instance has one owner: once a user holds a passkey, register/begin
// answers 403, whatever body an older client still sends.
func TestRegisterBegin_AfterAUserRegistered_IsClosed(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	registerViaRealCeremony(t, srv)

	for _, body := range []string{``, `{}`, `{"username":"newcomer","displayName":"Newcomer"}`} {
		resp, err := testClient(t).Post(srv.URL+"/api/v1/auth/register/begin", "application/json", strings.NewReader(body))
		require.NoError(t, err)
		raw := readAll(t, resp)
		_ = resp.Body.Close()

		assert.Equal(t, http.StatusForbidden, resp.StatusCode, body)
		assert.Contains(t, raw, "registration is closed")
	}
}

// Passkeys registered before the username went away sit under a username the
// visitor picked then. Signing in asks for none, and the passkey still works.
func TestLoginBegin_OwnerRegisteredUnderAChosenUsername_StillSignsIn(t *testing.T) {
	t.Parallel()
	srv, _, _, _, db, _ := newTestServerWithDatabase(t, noSources, false, 0)
	_, cred, authenticator := registerViaRealCeremony(t, srv)
	_, err := db.ExecContext(t.Context(), `UPDATE users SET username = 'ryan', display_name = 'Ryan'`)
	require.NoError(t, err)

	cookie := loginWithPasskey(t, srv, cred, authenticator)

	assert.NotEmpty(t, cookie.Value)
}

// The registration asks the visitor for no name: the server picks one.
func TestRegisterFinish_NamesTheOwnerItself(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/v1/auth/session", nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	var body struct {
		Username    string `json:"username"`
		DisplayName string `json:"displayName"`
	}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
	assert.Equal(t, testOwner, body.Username)
}

func TestLoginBegin_NobodyRegisteredYet_ReturnsNotFound(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)

	resp, err := testClient(t).Post(srv.URL+"/api/v1/auth/login/begin", "application/json", nil)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

// loginWithPasskey runs a login ceremony with no username and returns the
// session cookie the server issued.
func loginWithPasskey(tb testing.TB, srv *httptest.Server, cred virtualwebauthn.Credential, authenticator virtualwebauthn.Authenticator) *http.Cookie {
	tb.Helper()

	cookie, _ := loginWithPasskeyBody(tb, srv, cred, authenticator)

	return cookie
}

// loginWithPasskeyBody is loginWithPasskey that also returns the body
// login/finish answered with.
func loginWithPasskeyBody(tb testing.TB, srv *httptest.Server, cred virtualwebauthn.Credential, authenticator virtualwebauthn.Authenticator) (*http.Cookie, string) {
	tb.Helper()

	rp := virtualwebauthn.RelyingParty{Name: "Forge Board Test", ID: testRPID, Origin: testOrigin}
	beginResp, err := testClient(tb).Post(srv.URL+"/api/v1/auth/login/begin", "application/json", nil)
	require.NoError(tb, err)
	defer func() { _ = beginResp.Body.Close() }()
	require.Equal(tb, http.StatusOK, beginResp.StatusCode)

	options, err := virtualwebauthn.ParseAssertionOptions(readAll(tb, beginResp))
	require.NoError(tb, err)
	require.Empty(tb, options.AllowCredentials)

	finishResp, err := testClient(tb).Post(srv.URL+"/api/v1/auth/login/finish", "application/json",
		strings.NewReader(virtualwebauthn.CreateAssertionResponse(rp, authenticator, cred, *options)))
	require.NoError(tb, err)
	defer func() { _ = finishResp.Body.Close() }()
	finishBody := readAll(tb, finishResp)
	require.Equal(tb, http.StatusOK, finishResp.StatusCode, "login/finish body: %s", finishBody)

	for _, c := range finishResp.Cookies() {
		if c.Name == authpkg.CookieName {
			return c, finishBody
		}
	}
	tb.Fatal("no session cookie set by login/finish")

	return nil, ""
}

// Real bug, reported live: a reload between register/begin and
// register/finish (before the passkey prompt completes) used to leave a
// username permanently claimed with no credential attached — every retry
// hit 409, and login/begin 500'd since there was nothing to log in with.
func TestRegisterBegin_AbandonedRegistration_CanBeRetried(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)

	resp1, err := testClient(t).Post(srv.URL+"/api/v1/auth/register/begin", "application/json", nil)
	require.NoError(t, err)
	_ = resp1.Body.Close()
	require.Equal(t, http.StatusOK, resp1.StatusCode)

	resp2, err := testClient(t).Post(srv.URL+"/api/v1/auth/register/begin", "application/json", nil)
	require.NoError(t, err)
	defer func() { _ = resp2.Body.Close() }()
	assert.Equal(t, http.StatusOK, resp2.StatusCode)
}

func TestLoginBegin_AbandonedRegistration_ReturnsNotFoundNotServerError(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)

	resp, err := testClient(t).Post(srv.URL+"/api/v1/auth/register/begin", "application/json", nil)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	loginResp, err := testClient(t).Post(srv.URL+"/api/v1/auth/login/begin", "application/json", nil)
	require.NoError(t, err)
	defer func() { _ = loginResp.Body.Close() }()
	assert.Equal(t, http.StatusNotFound, loginResp.StatusCode)
}

func TestRegistrationStatus_NoUsersYet_IsOpen(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)

	resp, err := testClient(t).Get(srv.URL + "/api/v1/auth/registration-status")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusOK, resp.StatusCode)
	var body struct {
		Open bool `json:"open"`
	}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
	assert.True(t, body.Open)
}

func TestRegistrationStatus_AfterOneUserRegisters_IsClosed(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	registerViaRealCeremony(t, srv)

	resp, err := testClient(t).Get(srv.URL + "/api/v1/auth/registration-status")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusOK, resp.StatusCode)
	var body struct {
		Open bool `json:"open"`
	}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
	assert.False(t, body.Open)
}

// beginAndAttest starts a registration ceremony and returns the attestation
// response a virtual authenticator would send to finish it, so a test can
// decide when, and how many at once, to finish.
func beginAndAttest(tb testing.TB, srv *httptest.Server) string {
	tb.Helper()

	rp := virtualwebauthn.RelyingParty{Name: "Forge Board Test", ID: testRPID, Origin: testOrigin}
	resp, err := testClient(tb).Post(srv.URL+"/api/v1/auth/register/begin", "application/json", nil)
	require.NoError(tb, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(tb, http.StatusOK, resp.StatusCode)

	options, err := virtualwebauthn.ParseAttestationOptions(readAll(tb, resp))
	require.NoError(tb, err)

	return virtualwebauthn.CreateAttestationResponse(rp, virtualwebauthn.NewAuthenticator(), virtualwebauthn.NewCredential(virtualwebauthn.KeyTypeEC2), *options)
}

// Only the first passkey registration on an empty instance wins. Two visitors
// who both began before either finished leave one owner with one passkey: the
// second to finish is told registration is closed, and no account is left behind.
func TestRegisterFinish_TwoCeremoniesFinishingTogether_ExactlyOneWins(t *testing.T) {
	t.Parallel()
	srv, _, store, _, _, _ := newTestServerWithDatabase(t, noSources, false, 0)

	attestations := []string{beginAndAttest(t, srv), beginAndAttest(t, srv)}

	statuses := make([]int, len(attestations))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, attestation := range attestations {
		wg.Go(func() {
			<-start
			resp, err := testClient(t).Post(srv.URL+"/api/v1/auth/register/finish", "application/json", strings.NewReader(attestation))
			if err != nil {
				return
			}
			defer func() { _ = resp.Body.Close() }()
			statuses[i] = resp.StatusCode
		})
	}
	close(start)
	wg.Wait()

	assert.ElementsMatch(t, []int{http.StatusOK, http.StatusForbidden}, statuses)
	owner, err := store.Owner(t.Context())
	require.NoError(t, err)
	assert.Len(t, owner.Credentials, 1)
}

// A ceremony is single-use: its attestation replayed finds nothing to finish.
func TestRegisterFinish_ReplayedAttestation_IsRefused(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)

	first := beginAndAttest(t, srv)
	resp, err := testClient(t).Post(srv.URL+"/api/v1/auth/register/finish", "application/json", strings.NewReader(first))
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	resp, err = testClient(t).Post(srv.URL+"/api/v1/auth/register/finish", "application/json", strings.NewReader(first))
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

// Visitors who hit register/begin together, on a database with no user yet,
// all get a ceremony. Before, the loser of the race to create the owner got a
// server error.
func TestRegisterBegin_ManyAtOnceOnAFreshInstance_AllSucceed(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)

	statuses := make([]int, 8)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range statuses {
		wg.Go(func() {
			<-start
			resp, err := testClient(t).Post(srv.URL+"/api/v1/auth/register/begin", "application/json", nil)
			if err != nil {
				return
			}
			defer func() { _ = resp.Body.Close() }()
			statuses[i] = resp.StatusCode
		})
	}
	close(start)
	wg.Wait()

	assert.Equal(t, slices.Repeat([]int{http.StatusOK}, len(statuses)), statuses)
}

// beginLogin starts a login ceremony and returns the assertion options.
func beginLogin(tb testing.TB, srv *httptest.Server) *virtualwebauthn.AssertionOptions {
	tb.Helper()

	resp, err := testClient(tb).Post(srv.URL+"/api/v1/auth/login/begin", "application/json", nil)
	require.NoError(tb, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(tb, http.StatusOK, resp.StatusCode)

	options, err := virtualwebauthn.ParseAssertionOptions(readAll(tb, resp))
	require.NoError(tb, err)

	return options
}

// finishLogin posts a login response and returns the status it got.
func finishLogin(tb testing.TB, srv *httptest.Server, body string) int {
	tb.Helper()

	resp, err := testClient(tb).Post(srv.URL+"/api/v1/auth/login/finish", "application/json", strings.NewReader(body))
	require.NoError(tb, err)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode
}

// Anyone can call login/begin, so one visitor's begin must not undo another's:
// the owner on a laptop and a phone both finish, in either order.
func TestLoginFinish_TwoBeginsInterleaved_BothFinish(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	_, cred, authenticator := registerViaRealCeremony(t, srv)
	rp := virtualwebauthn.RelyingParty{Name: "Forge Board Test", ID: testRPID, Origin: testOrigin}

	first := beginLogin(t, srv)
	second := beginLogin(t, srv)

	assert.Equal(t, http.StatusOK, finishLogin(t, srv, virtualwebauthn.CreateAssertionResponse(rp, authenticator, cred, *first)))
	assert.Equal(t, http.StatusOK, finishLogin(t, srv, virtualwebauthn.CreateAssertionResponse(rp, authenticator, cred, *second)))
}

// A stranger who begins a login, or finishes one with junk, leaves the owner's
// pending sign-in alone.
func TestLoginFinish_StrangerBeginsAndFinishes_OwnersCeremonySurvives(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	_, cred, authenticator := registerViaRealCeremony(t, srv)
	rp := virtualwebauthn.RelyingParty{Name: "Forge Board Test", ID: testRPID, Origin: testOrigin}

	owners := beginLogin(t, srv)
	stranger := beginLogin(t, srv)
	junk := virtualwebauthn.CreateAssertionResponse(rp, authenticator, virtualwebauthn.NewCredential(virtualwebauthn.KeyTypeEC2), *stranger)
	assert.Equal(t, http.StatusBadRequest, finishLogin(t, srv, junk))
	assert.Equal(t, http.StatusBadRequest, finishLogin(t, srv, `{"not":"a credential"}`))

	assert.Equal(t, http.StatusOK, finishLogin(t, srv, virtualwebauthn.CreateAssertionResponse(rp, authenticator, cred, *owners)))
}

// The counter an authenticator reports is stored at login, so a cloned
// authenticator that falls behind it is caught on a later one.
func TestLoginFinish_StoresTheAuthenticatorsSignCount(t *testing.T) {
	t.Parallel()
	srv, _, store, _, _, _ := newTestServerWithDatabase(t, noSources, false, 0)
	_, cred, authenticator := registerViaRealCeremony(t, srv)
	rp := virtualwebauthn.RelyingParty{Name: "Forge Board Test", ID: testRPID, Origin: testOrigin}
	cred.Counter = 7

	status := finishLogin(t, srv, virtualwebauthn.CreateAssertionResponse(rp, authenticator, cred, *beginLogin(t, srv)))
	require.Equal(t, http.StatusOK, status)

	owner, err := store.Owner(t.Context())
	require.NoError(t, err)
	assert.Equal(t, uint32(7), owner.Credentials[0].Authenticator.SignCount)
}

// postForOptions posts to a begin endpoint and decodes the options into a generic
// map, so a test can read exactly what a visitor's browser would be handed.
func postForOptions(tb testing.TB, url string, cookie *http.Cookie) map[string]any {
	tb.Helper()

	req, err := http.NewRequest(http.MethodPost, url, nil)
	require.NoError(tb, err)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	resp, err := testClient(tb).Do(req)
	require.NoError(tb, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(tb, http.StatusOK, resp.StatusCode)

	var body map[string]any
	require.NoError(tb, json.Unmarshal([]byte(readAll(tb, resp)), &body))

	publicKey, ok := body["publicKey"].(map[string]any)
	require.True(tb, ok, "options carry a publicKey member")

	return publicKey
}

// Login finds the passkey on the device instead of being told which one, so a
// passkey must be stored on the device: a security key keeps only a resident
// key where the server asks for one.
func TestRegisterBegin_AsksForAResidentKey(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)

	selection, ok := postForOptions(t, srv.URL+"/api/v1/auth/register/begin", nil)["authenticatorSelection"].(map[string]any)
	require.True(t, ok)

	assert.Equal(t, "required", selection["residentKey"])
	assert.Equal(t, true, selection["requireResidentKey"])
}

// A passkey added from Settings is the way a security key that signed in by
// name before gets a resident key, so it asks for one as well.
func TestAddCredentialBegin_AsksForAResidentKey(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	selection, ok := postForOptions(t, srv.URL+"/api/v1/auth/credentials/begin", sessionCookie)["authenticatorSelection"].(map[string]any)
	require.True(t, ok)

	assert.Equal(t, "required", selection["residentKey"])
	assert.Equal(t, true, selection["requireResidentKey"])
}

// Anyone can call login/begin, so it hands out neither a credential ID nor a
// user: the device offers its own passkeys.
func TestLoginBegin_NamesNoCredentialsAndNoUser(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	_, _, _ = registerViaRealCeremony(t, srv)

	options := postForOptions(t, srv.URL+"/api/v1/auth/login/begin", nil)

	assert.Empty(t, options["allowCredentials"])
	assert.NotContains(t, options, "user")
}

// With no credential named, the passkey's user handle is what ties it to the
// account: one made for another user ID is refused even though it is a
// well-formed assertion from a credential the server holds.
func TestLoginFinish_PasskeyForAnotherUserHandle_IsRefused(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	_, cred, authenticator := registerViaRealCeremony(t, srv)
	rp := virtualwebauthn.RelyingParty{Name: "Forge Board Test", ID: testRPID, Origin: testOrigin}
	authenticator.Options.UserHandle = []byte("someone else")

	status := finishLogin(t, srv, virtualwebauthn.CreateAssertionResponse(rp, authenticator, cred, *beginLogin(t, srv)))

	assert.Equal(t, http.StatusBadRequest, status)
}
