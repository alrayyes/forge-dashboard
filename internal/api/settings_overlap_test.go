package api_test

import (
	"context"
	"net/http"
	"net/url"
	"path/filepath"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/alrayyes/forge-dashboard/internal/sqlinterleave"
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
	t.Cleanup(func() { _ = db.Close() })
	cipher, err := settingspkg.NewCipher(testEncryptionKey(t))
	require.NoError(t, err)
	store := settingspkg.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))

	f := &overlapFixture{connFixture: &connFixture{forge: newFakeForgejoInstance(t), db: db, store: store}, gate: gate}
	build := func(c settingspkg.Credentials) []dashboard.Source {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.built = append(f.built, c)

		return nil
	}
	srv, _, _, _, _, _ := newTestServerWithDatabase(t, build, false, 0, func(d *api.Deps) {
		d.SettingsStore = store
		d.ForgejoOAuth = oauth.NewForgejo(t.Context(), "client-id", "client-secret", connRedirect, store)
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

func (f *overlapFixture) lastBuilt(t *testing.T) settingspkg.Credentials {
	t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	require.NotEmpty(t, f.built)

	return f.built[len(f.built)-1]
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
		GitHubToken: "gh-token", GitHubUsername: "octocat", GitHubAppInstallationID: 42,
		ForgejoURL: "https://git.example.com", ForgejoToken: "fj-token", ForgejoUsername: "bob",
	}
}

// unchangedForm saves overlapSettings as the form shows them, tokens blank.
const unchangedForm = `{"githubUsername":"octocat","forgejoUrl":"https://git.example.com","forgejoUsername":"bob"}`

func (f *overlapFixture) disconnectForge(forge string) func(context.Context) error {
	return func(ctx context.Context) error { return f.store.DisconnectForge(ctx, forge) }
}

func assertForgeRemoved(t *testing.T, forge string, got settingspkg.Credentials) {
	t.Helper()

	if forge == "github" {
		assert.Empty(t, got.GitHubToken)
		assert.Empty(t, got.GitHubUsername)
		assert.Zero(t, got.GitHubAppInstallationID)

		return
	}
	assert.Empty(t, got.ForgejoURL)
	assert.Empty(t, got.ForgejoToken)
	assert.Empty(t, got.ForgejoUsername)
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

// A blank token in the form means "keep the saved one", so the saved one is
// what stands when the write happens, not what stood when the request came in.
func TestOverlap_ASettingsSaveBringsNoDisconnectedTokenBack(t *testing.T) {
	t.Parallel()

	bodies := map[string]string{
		"github":  `{"forgejoUrl":"https://git.example.com","forgejoUsername":"bob"}`,
		"forgejo": `{"githubUsername":"octocat","forgejoUrl":"https://git.example.com"}`,
	}
	for forge, body := range bodies {
		t.Run(forge, func(t *testing.T) {
			t.Parallel()

			f := newOverlapFixture(t)
			require.NoError(t, f.store.Set(t.Context(), overlapSettings()))

			f.during(t, sqlinterleave.BeforeSettingsWrite, f.disconnectForge(forge), func() {
				require.Equal(t, http.StatusOK, f.put(t, "/api/v1/settings", body))
			})

			got := f.saved(t)
			if forge == "github" {
				assert.Empty(t, got.GitHubToken)
			} else {
				assert.Empty(t, got.ForgejoToken)
			}
		})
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
	require.NoError(t, f.store.Set(t.Context(), settingspkg.Credentials{GitHubUsername: "octocat"}))
	query := "code=good-code&state=" + url.QueryEscape(f.begin(t))

	var status int
	f.during(t, sqlinterleave.BeforeSettingsWrite, func(context.Context) error {
		resp := f.callback(t, query)

		return resp.Body.Close()
	}, func() {
		status = f.put(t, "/api/v1/settings", `{"githubUsername":"octocat","forgejoUrl":""}`)
	})

	assert.Equal(t, http.StatusBadRequest, status)
	assert.Equal(t, f.forge.server.URL, f.saved(t).ForgejoURL)
}

func TestOverlap_AForgejoSignInUndoesNothingSavedMeanwhile(t *testing.T) {
	t.Parallel()

	f := newOverlapFixture(t)
	require.NoError(t, f.store.Set(t.Context(), settingspkg.Credentials{
		GitHubToken: "gh-token", GitHubUsername: "octocat", GitHubAppInstallationID: 42,
	}))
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
	assert.Equal(t, "alice", got.ForgejoUsername)
	assert.Equal(t, 1, f.storedRows(t), "the link's token pair")
}

// A disconnect that lands once the save is written, but before the save has
// rebuilt the sources, must not be undone in what is being read.
func TestOverlap_ASettingsSaveRunsNoSourceFromARemovedToken(t *testing.T) {
	t.Parallel()

	f := newOverlapFixture(t)
	require.NoError(t, f.store.Set(t.Context(), overlapSettings()))

	f.during(t, sqlinterleave.AfterCommit, f.disconnectForge("github"), func() {
		require.Equal(t, http.StatusOK, f.put(t, "/api/v1/settings", `{"githubUsername":"hubot"}`))
	})

	assert.Empty(t, f.lastBuilt(t).GitHubToken)
}
