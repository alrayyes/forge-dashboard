package api_test

import (
	"context"
	"net/http"
	"net/url"
	"path/filepath"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	authpkg "github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/alrayyes/forge-dashboard/internal/sqlinterleave"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// overlapFixture is a connFixture whose settings database can run a second
// writer in the middle of a request (#5304).
type overlapFixture struct {
	*connFixture
	gate *sqlinterleave.Gate

	mu    sync.Mutex
	built []settingspkg.Credentials
}

func newOverlapFixture(t *testing.T) *overlapFixture {
	t.Helper()

	db, gate, err := sqlinterleave.Open(dbdsn.For(filepath.Join(t.TempDir(), "settings.db")))
	require.NoError(t, err)
	t.Cleanup(func() { closeDatabase(t, db) })
	cipher, err := settingspkg.NewCipher(testEncryptionKey(t))
	require.NoError(t, err)
	store := settingspkg.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))

	f := &overlapFixture{connFixture: &connFixture{forge: newFakeForgejoInstance(t), db: db, store: store, clientID: "client-id"}, gate: gate}
	build := func(c settingspkg.Credentials) []dashboard.Source {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.built = append(f.built, c)

		return nil
	}
	srv, _, _, _, _ := newTestServerWithDatabase(t, build, false, 0, func(d *api.Deps) {
		d.SettingsStore = store
		// One database for both, as the server has: a disconnect reads the passkeys.
		d.AuthStore = authpkg.NewStore(db)
		require.NoError(t, d.AuthStore.Init(t.Context()))
		wa, err := webauthn.New(&webauthn.Config{RPID: testRPID, RPDisplayName: "Forge Board Test", RPOrigins: []string{testOrigin}})
		require.NoError(t, err)
		d.AuthService = authpkg.NewService(wa, d.AuthStore)
		d.ForgejoOAuth = oauth.NewForgejo(t.Context(), connRedirect, store)
		d.ForgejoOAuth.UseClientStore(store)
		f.conn = d.ForgejoOAuth
	})
	f.srv = srv
	f.cookie, _, _ = registerViaRealCeremony(t, srv)

	return f
}

// during runs second at point in the middle of request, and fails the test if
// the request never got there.
func (f *overlapFixture) during(t *testing.T, point sqlinterleave.Point, second func(context.Context) error, request func()) {
	t.Helper()

	var secondErr error
	f.gate.Arm(point, func() { secondErr = second(context.Background()) })
	request()
	require.False(t, f.gate.Pending(), "the second writer never ran")
	require.NoError(t, secondErr)
}

func (f *overlapFixture) saved(t *testing.T) settingspkg.Credentials {
	t.Helper()

	c, err := f.store.Get(t.Context())
	require.NoError(t, err)

	return c
}

func (f *overlapFixture) put(t *testing.T, path, body string) int {
	t.Helper()

	resp := doJSON(t, http.MethodPut, f.srv.URL+path, body, f.cookie)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode
}

func overlapSettings() settingspkg.Credentials {
	return settingspkg.Credentials{
		ForgejoURL: "https://git.example.com", ForgejoAccount: "bob",
	}
}

// unchangedForm saves overlapSettings as the form shows them, tokens blank.
const unchangedForm = `{"forgejoUrl":"https://git.example.com"}`

func (f *overlapFixture) disconnectForge(forge string) func(context.Context) error {
	return func(ctx context.Context) error { return f.store.DisconnectForge(ctx, forge) }
}

func assertForgeRemoved(t *testing.T, forge string, got settingspkg.Credentials) {
	t.Helper()

	if forge == "github" {
		assert.Empty(t, got.GitHubAppInstallationIDs)

		return
	}
	// The address outlives a disconnect, the sign-in doesn't.
	assert.Equal(t, "https://git.example.com", got.ForgejoURL)
	assert.Empty(t, got.ForgejoAccount)
}

func TestOverlap_AThemeOrTimezoneSaveBringsNothingDisconnectedBack(t *testing.T) {
	t.Parallel()

	saves := map[string]struct{ path, body string }{
		"theme":    {"/api/v1/settings/theme", `{"theme":"dark"}`},
		"timezone": {"/api/v1/settings/timezone", `{"timezone":"Europe/Amsterdam"}`},
	}
	for name, save := range saves {
		for _, forge := range []string{"github", "forgejo"} {
			t.Run(name+" over a "+forge+" disconnect", func(t *testing.T) {
				t.Parallel()

				f := newOverlapFixture(t)
				require.NoError(t, f.store.Set(t.Context(), overlapSettings()))

				f.during(t, sqlinterleave.BeforeSettingsWrite, f.disconnectForge(forge), func() {
					require.Equal(t, http.StatusOK, f.put(t, save.path, save.body))
				})

				got := f.saved(t)
				assertForgeRemoved(t, forge, got)
				assert.Equal(t, save.body, map[string]string{
					"theme":    `{"theme":"` + got.Theme + `"}`,
					"timezone": `{"timezone":"` + got.Timezone + `"}`,
				}[name])
			})
		}
	}
}

func TestOverlap_ASettingsSaveLeavesTheThemeAndTimezoneAlone(t *testing.T) {
	t.Parallel()

	f := newOverlapFixture(t)
	require.NoError(t, f.store.Set(t.Context(), overlapSettings()))

	f.during(t, sqlinterleave.BeforeSettingsWrite, func(context.Context) error {
		assert.Equal(t, http.StatusOK, f.put(t, "/api/v1/settings/theme", `{"theme":"dark"}`))
		assert.Equal(t, http.StatusOK, f.put(t, "/api/v1/settings/timezone", `{"timezone":"Europe/Amsterdam"}`))

		return nil
	}, func() {
		require.Equal(t, http.StatusOK, f.put(t, "/api/v1/settings", unchangedForm))
	})

	got := f.saved(t)
	assert.Equal(t, "dark", got.Theme)
	assert.Equal(t, "Europe/Amsterdam", got.Timezone)
}

// The form was loaded before the account was linked, so it still holds no
// address. Saving it must not move the linked instance.
func TestOverlap_ASettingsSaveCannotMoveAnInstanceLinkedMeanwhile(t *testing.T) {
	t.Parallel()

	f := newOverlapFixture(t)
	require.NoError(t, f.store.Set(t.Context(), settingspkg.Credentials{RenovateRebaseLabel: "retry"}))
	query := "code=good-code&state=" + url.QueryEscape(f.begin(t))

	var status int
	f.during(t, sqlinterleave.BeforeSettingsWrite, func(context.Context) error {
		resp := f.callback(t, query)

		return resp.Body.Close()
	}, func() {
		status = f.put(t, "/api/v1/settings", `{"forgejoUrl":""}`)
	})

	assert.Equal(t, http.StatusBadRequest, status)
	assert.Equal(t, f.forge.server.URL, f.saved(t).ForgejoURL)
}

func TestOverlap_AForgejoSignInUndoesNothingSavedMeanwhile(t *testing.T) {
	t.Parallel()

	f := newOverlapFixture(t)
	require.NoError(t, f.store.Set(t.Context(), settingspkg.Credentials{ForgejoURL: "https://git.example.com"}))
	query := "code=good-code&state=" + url.QueryEscape(f.begin(t))

	f.during(t, sqlinterleave.BeforeSettingsWrite, func(ctx context.Context) error {
		assert.Equal(t, http.StatusOK, f.put(t, "/api/v1/settings/theme", `{"theme":"dark"}`))

		return f.store.DisconnectForge(ctx, "github")
	}, func() {
		resp := f.callback(t, query)
		require.NoError(t, resp.Body.Close())
	})

	got := f.saved(t)
	assertForgeRemoved(t, "github", got)
	assert.Equal(t, "dark", got.Theme)
	assert.Equal(t, f.forge.server.URL, got.ForgejoURL)
	assert.Equal(t, "alice", got.ForgejoAccount)
	assert.Equal(t, 1, f.storedRows(t), "the link's token pair")
}
