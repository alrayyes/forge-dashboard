package api_test

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	authpkg "github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	manifestURL = "/api/v1/connections/github/app/manifest"
	createdURL  = "/api/v1/connections/github/app/created"
	boardOrigin = "https://board.example.com"
)

// fakeAppCreator is GitHub's side of the manifest flow.
type fakeAppCreator struct {
	mu         sync.Mutex
	app        api.CreatedGitHubApp
	convertErr error
	hookErr    error
	codes      []string
	hooks      []hookCall
}

type hookCall struct {
	appID               int64
	key, url, secretSet string
}

func (f *fakeAppCreator) Convert(_ context.Context, code string) (api.CreatedGitHubApp, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.codes = append(f.codes, code)
	if f.convertErr != nil {
		return api.CreatedGitHubApp{}, f.convertErr
	}

	return f.app, nil
}

func (f *fakeAppCreator) SetHookConfig(_ context.Context, appID int64, key, hookURL, secret string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.hooks = append(f.hooks, hookCall{appID: appID, key: key, url: hookURL, secretSet: secret})

	return f.hookErr
}

func (f *fakeAppCreator) convertCalls() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.codes...)
}

func (f *fakeAppCreator) hookCalls() []hookCall {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]hookCall(nil), f.hooks...)
}

type manifestFixture struct {
	srv       string
	cookie    *http.Cookie
	store     *settingspkg.Store
	db        *sql.DB
	authStore *authpkg.Store
	creator   *fakeAppCreator
	runtime   *fakeAppRuntime
	clock     *manifestClock
}

type manifestClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *manifestClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.now
}

func (c *manifestClock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func newManifestFixture(t *testing.T, origin string, more ...func(*api.Deps)) manifestFixture {
	t.Helper()

	creator := &fakeAppCreator{app: api.CreatedGitHubApp{ //nolint:gosec // fake values the tests look for
		ID: 333, ClientID: "Iv1.made", Slug: "made-app", Name: "Made app", Owner: "octo",
		ClientSecret: "MADE-CLIENT-SECRET", PrivateKeyPEM: "MADE-PRIVATE-KEY", WebhookSecret: "GITHUB-MADE-HOOK-SECRET",
	}}
	runtime := &fakeAppRuntime{next: api.GitHubAppInUse{Configured: true, ID: 333, ClientID: "Iv1.made", Slug: "made-app"}}
	clock := &manifestClock{now: time.Date(2026, 12, 5, 10, 0, 0, 0, time.UTC)}

	srv, _, authStore, store, db := newTestServerWithDatabase(t, noSources, false, 0, func(d *api.Deps) {
		d.GitHubAppRuntime = runtime
		d.GitHubAppCreator = creator
		d.PublicOrigin = origin
		d.ManifestNow = clock.Now
		for _, set := range more {
			set(d)
		}
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)

	return manifestFixture{srv: srv.URL, cookie: cookie, db: db, store: store, authStore: authStore, creator: creator, runtime: runtime, clock: clock}
}

type startedManifest struct {
	PostURL   string         `json:"postUrl"`
	Manifest  map[string]any `json:"manifest"`
	ExpiresAt time.Time      `json:"expiresAt"`
}

func (f manifestFixture) start(t *testing.T, body string) startedManifest {
	t.Helper()

	resp := doJSON(t, http.MethodPost, f.srv+manifestURL, body, f.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var got startedManifest
	require.NoError(t, readJSON(resp, &got))

	return got
}

func stateOf(t *testing.T, postURL string) string {
	t.Helper()

	u, err := url.Parse(postURL)
	require.NoError(t, err)

	return u.Query().Get("state")
}

func (f manifestFixture) created(t *testing.T, cookie *http.Cookie, query string) *http.Response {
	t.Helper()

	req, err := http.NewRequest(http.MethodGet, f.srv+createdURL+"?"+query, nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	client := testClient(t)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })

	return resp
}

func (f manifestFixture) savedApp(t *testing.T) (settingspkg.GitHubApp, bool) {
	t.Helper()

	app, found, err := f.store.GitHubApp(t.Context())
	require.NoError(t, err)

	return app, found
}

func TestGitHubAppManifest_NeedsTheOwnersSession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	token := createTestAPIToken(t, srv.URL, cookie)

	anon := doJSON(t, http.MethodPost, srv.URL+manifestURL, `{"webhook":false}`, nil)
	_ = anon.Body.Close()
	assert.Equal(t, http.StatusUnauthorized, anon.StatusCode)

	bearer := doWithBearer(t, http.MethodPost, srv.URL+manifestURL, `{"webhook":false}`, token)
	_ = bearer.Body.Close()
	assert.Equal(t, http.StatusForbidden, bearer.StatusCode)

	callback := doWithBearer(t, http.MethodGet, srv.URL+createdURL+"?code=c&state=s", "", token)
	_ = callback.Body.Close()
	assert.Equal(t, http.StatusForbidden, callback.StatusCode)
}

func TestGitHubAppManifest_Start_BuildsTheManifestFromTheConfiguredOrigin(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)

	req, err := http.NewRequest(http.MethodPost, f.srv+manifestURL, strings.NewReader(`{"webhook":true}`))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	req.Host = "evil.example.net"
	req.AddCookie(f.cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)

	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var got startedManifest
	require.NoError(t, readJSON(resp, &got))

	m := got.Manifest
	assert.Equal(t, boardOrigin, m["url"])
	assert.Equal(t, boardOrigin+"/api/v1/connections/github/app/created", m["redirect_url"])
	assert.Equal(t, []any{boardOrigin + "/api/v1/connections/github/callback"}, m["callback_urls"])
	assert.Equal(t, boardOrigin+"/api/v1/connections/github/installed", m["setup_url"])
	assert.Equal(t, true, m["setup_on_update"])
	assert.Equal(t, false, m["request_oauth_on_install"])
	assert.Equal(t, false, m["public"])
	assert.Empty(t, m["default_events"])
	assert.LessOrEqual(t, len(m["name"].(string)), 34)
	assert.NotContains(t, got.PostURL+m["url"].(string), "evil.example.net")
}

func TestGitHubAppManifest_Start_AsksForTheRightPermissions(t *testing.T) {
	t.Parallel()

	got := newManifestFixture(t, boardOrigin).start(t, `{"webhook":false}`)

	assert.Equal(t, map[string]any{
		"contents": "write", "issues": "write", "pull_requests": "write", "repository_hooks": "write",
		"actions": "write", "workflows": "write",
		"checks": "read", "statuses": "read", "administration": "read", "vulnerability_alerts": "read", "secret_scanning_alerts": "read", "repository_advisories": "read", "security_events": "read", "deployments": "write", "metadata": "read",
		"organization_self_hosted_runners": "read", "members": "read",
		"organization_administration": "read", "organization_plan": "read", "organization_personal_access_tokens": "read",
		"plan": "read",
	}, got.Manifest["default_permissions"])
}

func TestGitHubAppManifest_Start_PostsToTheAccountOrTheOrganization(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)

	mine := f.start(t, `{"webhook":false}`)
	assert.True(t, strings.HasPrefix(mine.PostURL, "https://github.com/settings/apps/new?state="), mine.PostURL)

	org := f.start(t, `{"webhook":false,"owner":"acme-org"}`)
	assert.True(t, strings.HasPrefix(org.PostURL, "https://github.com/organizations/acme-org/settings/apps/new?state="), org.PostURL)
}

func TestGitHubAppManifest_Start_RefusesAnOwnerThatIsNotALogin(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)

	for _, owner := range []string{"../evil", "a b", "x/y", "-lead", "trail-", "a?b=c", strings.Repeat("a", 40)} {
		resp := doJSON(t, http.MethodPost, f.srv+manifestURL, `{"webhook":false,"owner":"`+owner+`"}`, f.cookie)
		_ = resp.Body.Close()
		assert.Equal(t, http.StatusBadRequest, resp.StatusCode, owner)
	}
}

func TestGitHubAppManifest_Start_RefusesAReturnToThatIsNotListed(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)

	resp := doJSON(t, http.MethodPost, f.srv+manifestURL, `{"webhook":false,"returnTo":"https://evil.example.net"}`, f.cookie)
	_ = resp.Body.Close()
	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestGitHubAppManifest_Start_TheWebhookIsActiveOnlyWhenChosenOnAPublicAddress(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name, origin, body string
		active             bool
	}{
		{"chosen on a public address", boardOrigin, `{"webhook":true}`, true},
		{"not chosen", boardOrigin, `{"webhook":false}`, false},
		{"chosen on a private address", "http://192.168.1.5:8080", `{"webhook":true}`, false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			hook, ok := newManifestFixture(t, tc.origin).start(t, tc.body).Manifest["hook_attributes"].(map[string]any)
			require.True(t, ok)
			assert.Equal(t, tc.active, hook["active"])
			assert.True(t, strings.HasPrefix(hook["url"].(string), tc.origin+"/api/webhooks/github/"), hook["url"])
		})
	}
}

func TestGitHubAppManifest_Start_StatesDiffer(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	a, b := stateOf(t, f.start(t, `{"webhook":false}`).PostURL), stateOf(t, f.start(t, `{"webhook":false}`).PostURL)

	assert.GreaterOrEqual(t, len(a), 20)
	assert.NotEqual(t, a, b)
}

func TestGitHubAppManifest_Start_StatesExpireAfterOneHour(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)

	assert.Equal(t, f.clock.Now().Add(time.Hour), f.start(t, `{"webhook":false}`).ExpiresAt)
}

func TestGitHubAppManifest_Created_StoresAndAppliesTheAppThenReturns(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":false}`).PostURL)

	resp := f.created(t, f.cookie, "code=THE-CODE&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, "/setup", resp.Header.Get("Location"))
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Equal(t, []string{"THE-CODE"}, f.creator.convertCalls())
	assert.Equal(t, 1, f.runtime.callCount())

	app, found := f.savedApp(t)
	require.True(t, found)
	assert.Equal(t, int64(333), app.ID)
	assert.Equal(t, "Iv1.made", app.ClientID)
	assert.Equal(t, "made-app", app.Slug)
	assert.Equal(t, "MADE-CLIENT-SECRET", app.ClientSecret)
	assert.Equal(t, "MADE-PRIVATE-KEY", app.PrivateKeyPEM)
}

func TestGitHubAppManifest_Created_ReturnsToTheSettingsPageItStartedFrom(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":false,"returnTo":"settings"}`).PostURL)

	resp := f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Equal(t, "/settings.html#connections", resp.Header.Get("Location"))
}

// App creation belongs to Settings, so a start that names the Account page
// ends there.
func TestGitHubAppManifest_Created_StartedForAccountEndsOnSettings(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":false,"returnTo":"account"}`).PostURL)

	resp := f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Equal(t, "/settings.html#connections", resp.Header.Get("Location"))
}

func TestGitHubAppManifest_Created_NeverPutsASecretInTheRedirect(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":false}`).PostURL)

	resp := f.created(t, f.cookie, "code=THE-CODE&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	for _, secret := range []string{"MADE-CLIENT-SECRET", "MADE-PRIVATE-KEY", "GITHUB-MADE-HOOK-SECRET", "THE-CODE"} {
		assert.NotContains(t, resp.Header.Get("Location"), secret)
	}
}

func TestGitHubAppManifest_Created_AStateWorksOnce(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":false}`).PostURL)

	first := f.created(t, f.cookie, "code=c1&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup
	again := f.created(t, f.cookie, "code=c2&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Equal(t, "/setup", first.Header.Get("Location"))
	assert.Equal(t, "/setup?error=app_invalid_state", again.Header.Get("Location"))
	assert.Equal(t, []string{"c1"}, f.creator.convertCalls())
}

func TestGitHubAppManifest_Created_ARefusedStateChangesNothing(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		query func(f manifestFixture, state string) string
		prep  func(f manifestFixture)
	}{
		{"an unknown state", func(manifestFixture, string) string { return "code=c&state=NOPE" }, func(manifestFixture) {}},
		{"no state", func(manifestFixture, string) string { return "code=c" }, func(manifestFixture) {}},
		{"an empty state", func(manifestFixture, string) string { return "code=c&state=" }, func(manifestFixture) {}},
		{"an expired state", func(_ manifestFixture, s string) string { return "code=c&state=" + s }, func(f manifestFixture) { f.clock.advance(time.Hour + time.Second) }},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			f := newManifestFixture(t, boardOrigin)
			state := stateOf(t, f.start(t, `{"webhook":false}`).PostURL)
			tc.prep(f)

			resp := f.created(t, f.cookie, tc.query(f, state)) //nolint:bodyclose // the helper closes the body in t.Cleanup

			assert.Equal(t, "/setup?error=app_invalid_state", resp.Header.Get("Location"))
			assert.Empty(t, f.creator.convertCalls())
			assert.Equal(t, 0, f.runtime.callCount())

			_, found := f.savedApp(t)
			assert.False(t, found)
		})
	}
}

func TestGitHubAppManifest_Created_AStateStartedInAnotherSessionIsRefused(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":false}`).PostURL)

	token, err := f.authStore.CreateSession(t.Context(), time.Hour)
	require.NoError(t, err)

	other := f.created(t, &http.Cookie{Name: authpkg.CookieName, Value: token}, "code=c&state="+state) //nolint:bodyclose,gosec // a fixture cookie; the helper closes the body
	assert.Equal(t, "/setup?error=app_invalid_state", other.Header.Get("Location"))
	assert.Empty(t, f.creator.convertCalls())

	// The other session did not use the state up: its owner can still finish.
	mine := f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup
	assert.Equal(t, "/setup", mine.Header.Get("Location"))
}

func TestGitHubAppManifest_Created_AFailedExchangeStoresNothing(t *testing.T) {
	t.Parallel()

	for _, returnTo := range []string{"setup", "settings"} {
		t.Run(returnTo, func(t *testing.T) {
			t.Parallel()

			f := newManifestFixture(t, boardOrigin)
			f.creator.convertErr = errors.New("GitHub answered 404")
			state := stateOf(t, f.start(t, `{"webhook":false,"returnTo":"`+returnTo+`"}`).PostURL)

			resp := f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

			want := "/setup?error=app_creation_failed"
			if returnTo == "settings" {
				want = "/settings.html?error=app_creation_failed&forge=github#connections"
			}

			assert.Equal(t, want, resp.Header.Get("Location"))
			assert.Equal(t, 0, f.runtime.callCount())

			_, found := f.savedApp(t)
			assert.False(t, found)
		})
	}
}

func TestGitHubAppManifest_Created_AMissingCodeIsAFailedCreation(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":false}`).PostURL)

	resp := f.created(t, f.cookie, "state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Equal(t, "/setup?error=app_creation_failed", resp.Header.Get("Location"))
	assert.Empty(t, f.creator.convertCalls())
}

func TestGitHubAppManifest_Created_WithTheWebhookChosenPointsItAtTheBoardWithItsOwnSecret(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":true}`).PostURL)

	resp := f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup
	assert.Equal(t, "/setup", resp.Header.Get("Location"))

	token, secret, err := f.store.EnsureWebhookCredentials(t.Context())
	require.NoError(t, err)

	hooks := f.creator.hookCalls()
	require.Len(t, hooks, 1)
	assert.Equal(t, hookCall{appID: 333, key: "MADE-PRIVATE-KEY", url: boardOrigin + "/api/webhooks/github/" + token, secretSet: secret}, hooks[0])

	app, _ := f.savedApp(t)
	assert.Equal(t, secret, app.WebhookSecret)
}

func TestGitHubAppManifest_Created_WithoutTheWebhookSetsNoneAndKeepsNoSecret(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	state := stateOf(t, f.start(t, `{"webhook":false}`).PostURL)

	_ = f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Empty(t, f.creator.hookCalls())

	app, _ := f.savedApp(t)
	assert.Empty(t, app.WebhookSecret)
}

func TestGitHubAppManifest_Created_AWebhookThatCouldNotBeSetLeavesTheAppSavedAndSaysSo(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, boardOrigin)
	f.creator.hookErr = errors.New("refused")
	state := stateOf(t, f.start(t, `{"webhook":true}`).PostURL)

	resp := f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Equal(t, "/setup?webhook=not_set", resp.Header.Get("Location"))

	app, found := f.savedApp(t)
	require.True(t, found)
	assert.Equal(t, int64(333), app.ID)
	assert.Empty(t, app.WebhookSecret)
	assert.Equal(t, 1, f.runtime.callCount())
}

func TestGitHubAppManifest_Created_OnAPrivateAddressNoWebhookIsSet(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, "http://localhost:8080")
	state := stateOf(t, f.start(t, `{"webhook":true}`).PostURL)

	resp := f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	assert.Equal(t, "/setup", resp.Header.Get("Location"))
	assert.Empty(t, f.creator.hookCalls())
}

func TestGitHubAppManifest_Start_RefusesWithoutAnEncryptionKey(t *testing.T) {
	t.Parallel()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "plain.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	// A fresh database of its own with a nil-cipher store, outside the server
	// helper that copies the shared template, so it calls Init itself.
	plain := settingspkg.NewStore(db, nil)
	require.NoError(t, plain.Init(t.Context()))

	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.SettingsStore = plain
		d.GitHubAppCreator = &fakeAppCreator{}
		d.PublicOrigin = boardOrigin
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPost, srv.URL+manifestURL, `{"webhook":false}`, cookie)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusConflict, resp.StatusCode)
}

func TestGitHubAppManifest_Start_RefusesWithoutAPublicOrigin(t *testing.T) {
	t.Parallel()

	f := newManifestFixture(t, "")

	resp := doJSON(t, http.MethodPost, f.srv+manifestURL, `{"webhook":false}`, f.cookie)
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusConflict, resp.StatusCode)
}
