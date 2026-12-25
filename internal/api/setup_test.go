package api_test

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/url"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// setupFixture is one server that can link both forges, each against a fake.
type setupFixture struct {
	gh *ghConnFixture
	fj *connFixture
}

func newSetupFixture(t *testing.T, slug string) *setupFixture {
	t.Helper()

	ghHost := newFakeGitHubHost(t)
	forge := newFakeForgejoInstance(t)
	var store *settingspkg.Store
	srv, _, _, _, db := newTestServerWithDatabase(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0,
		func(d *api.Deps) {
			d.PublicOrigin = testOrigin
			d.GitHubAppSlug = slug
			d.GitHubOAuth = oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", ghConnRedirect, d.SettingsStore,
				oauth.GitHubURLs{Web: ghHost.server.URL, API: ghHost.server.URL})
			d.ForgejoOAuth = oauth.NewForgejo(t.Context(), connRedirect, d.SettingsStore)
			d.ForgejoOAuth.UseClientStore(d.SettingsStore)
			store = d.SettingsStore
		})
	cookie, _, _ := registerViaRealCeremony(t, srv)

	return &setupFixture{
		gh: &ghConnFixture{srv: srv, cookie: cookie, gh: ghHost, db: db},
		fj: &connFixture{srv: srv, cookie: cookie, forge: forge, db: db, store: store, clientID: "client-id"},
	}
}

func (f *setupFixture) read(t *testing.T) map[string]any {
	t.Helper()

	resp := doJSON(t, http.MethodGet, f.gh.srv.URL+"/api/v1/setup", "", f.gh.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var body map[string]any
	require.NoError(t, readJSON(resp, &body))

	return body
}

// linkForgejo walks the sign-in with a Client ID the owner names.
func (f *setupFixture) linkForgejo(t *testing.T) {
	t.Helper()

	status, body := f.fj.startPublic(t, "owners-client")
	require.Equal(t, http.StatusOK, status, "%v", body)

	u, err := url.Parse(body["authorizeUrl"].(string))
	require.NoError(t, err)
	f.fj.forge.mu.Lock()
	f.fj.forge.challenge = u.Query().Get("code_challenge")
	f.fj.forge.mu.Unlock()

	resp := f.fj.callback(t, "code=good-code&state="+url.QueryEscape(u.Query().Get("state")))
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusSeeOther, resp.StatusCode)
}

func section(t *testing.T, body map[string]any, key string) map[string]any {
	t.Helper()

	s, ok := body[key].(map[string]any)
	require.True(t, ok, "%s is missing from %v", key, body)

	return s
}

func TestSetupGet_RequiresASession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/setup", "", nil)
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestSetupGet_BeforeAnythingIsLinked(t *testing.T) {
	t.Parallel()

	body := newSetupFixture(t, "forge-board").read(t)
	gh, fj := section(t, body, "github"), section(t, body, "forgejo")

	t.Run("github is configured", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, true, gh["configured"])
	})

	t.Run("github is not authorized", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, false, gh["authorized"])
	})

	t.Run("github names where to install the app", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "https://github.com/apps/forge-board/installations/new", gh["installUrl"])
	})

	t.Run("github lists no installations", func(t *testing.T) {
		t.Parallel()
		assert.Empty(t, gh["installations"])
	})

	t.Run("forgejo gives the redirect uri to register", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, connRedirect, fj["redirectUri"])
	})

	t.Run("forgejo gives the scopes the sign-in asks for", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, []any{"write:repository", "write:issue", "read:user"}, fj["scopes"])
	})

	t.Run("forgejo is not linked", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, false, fj["linked"])
	})

	t.Run("forgejo has no address or client id to fill in", func(t *testing.T) {
		t.Parallel()
		assert.Empty(t, fj["instanceUrl"])
		assert.Empty(t, fj["clientId"])
	})

	t.Run("nothing has refreshed yet", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, false, body["refreshed"])
	})
}

func TestSetupGet_WithoutASlug_HasNoInstallURL(t *testing.T) {
	t.Parallel()

	gh := section(t, newSetupFixture(t, "").read(t), "github")

	assert.Empty(t, gh["installUrl"])
}

func TestSetupGet_AfterGitHubAuthorizes_ListsTheAccountsInstallations(t *testing.T) {
	t.Parallel()

	f := newSetupFixture(t, "forge-board")
	f.gh.connect(t)
	saved := f.gh.installed(t, "installation_id=200&setup_action=install")
	_ = saved.Body.Close()

	gh := section(t, f.read(t), "github")

	t.Run("authorized as the account", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "octocat", gh["account"])
	})

	t.Run("every installation GitHub lists", func(t *testing.T) {
		t.Parallel()
		assert.Len(t, gh["installations"], 2)
	})

	t.Run("every one listed is saved", func(t *testing.T) {
		t.Parallel()

		var savedIDs []float64
		for _, raw := range gh["installations"].([]any) {
			in := raw.(map[string]any)
			if in["saved"] == true {
				savedIDs = append(savedIDs, in["id"].(float64))
			}
		}
		assert.Equal(t, []float64{100, 200}, savedIDs)
	})
}

func TestSetupGet_AfterForgejoLinks_NamesTheInstanceAndAccount(t *testing.T) {
	t.Parallel()

	f := newSetupFixture(t, "forge-board")
	f.linkForgejo(t)

	fj := section(t, f.read(t), "forgejo")

	t.Run("linked", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, true, fj["linked"])
	})

	t.Run("the account", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "alice", fj["account"])
	})

	t.Run("the instance", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, f.fj.forge.server.URL, fj["instanceUrl"])
	})
}

// Disconnecting keeps what the owner typed, so the form can be filled in again,
// and an address on its own is still not a set-up forge.
func TestSetupGet_AfterForgejoIsDisconnected_KeepsTheAddressAndClientID(t *testing.T) {
	t.Parallel()

	f := newSetupFixture(t, "forge-board")
	f.linkForgejo(t)
	require.Equal(t, http.StatusNoContent, f.fj.disconnect(t))

	fj := section(t, f.read(t), "forgejo")

	assert.Equal(t, false, fj["linked"])
	assert.Empty(t, fj["account"])
	assert.Equal(t, f.fj.forge.server.URL, fj["instanceUrl"])
	assert.Equal(t, "owners-client", fj["clientId"])
}

// setupInstallations is github.installations and whether they could be listed.
func (c *ghConnFixture) setupInstallations(t *testing.T) ([]api.SetupInstallation, bool) {
	t.Helper()

	resp := doJSON(t, http.MethodGet, c.srv.URL+"/api/v1/setup", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var body struct {
		GitHub struct {
			Installations            []map[string]any `json:"installations"`
			InstallationsUnavailable bool             `json:"installationsUnavailable"`
		} `json:"github"`
	}
	require.NoError(t, readJSON(resp, &body))

	out := []api.SetupInstallation{}
	for _, in := range body.GitHub.Installations {
		require.Contains(t, in, "suspended")
		out = append(out, api.SetupInstallation{
			ID:           int64(in["id"].(float64)),
			AccountLogin: in["accountLogin"].(string),
			Saved:        in["saved"].(bool),
			Suspended:    in["suspended"].(bool),
		})
	}

	return out, body.GitHub.InstallationsUnavailable
}

func ghSuspendedInstallation(id int64, login string) map[string]any {
	in := ghInstallation(id, login)
	in["suspended_at"] = "2026-01-02T03:04:05Z"

	return in
}

func TestSetupGet_SaysWhichInstallationsGitHubHasSuspended(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghSuspendedInstallation(100, "octocat"), ghInstallation(200, "acme-org"))
	c.signIn(t, "setup")

	listed, unavailable := c.setupInstallations(t)

	assert.False(t, unavailable)
	assert.Equal(t, []api.SetupInstallation{
		{ID: 100, AccountLogin: "octocat", Saved: true, Suspended: true},
		{ID: 200, AccountLogin: "acme-org", Saved: true, Suspended: false},
	}, listed)
}

// GitHub's list is the fact while it answers, whatever is stored: a webhook
// that never arrived leaves the stored status behind.
func TestSetupGet_ASuspensionGitHubNoLongerLists_IsNotReported(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghInstallation(100, "octocat"))
	c.signIn(t, "setup")
	require.NoError(t, c.store.SetInstallationSuspended(t.Context(), 100, true))

	listed, _ := c.setupInstallations(t)

	assert.Equal(t, []api.SetupInstallation{{ID: 100, AccountLogin: "octocat", Saved: true}}, listed)
}

func TestSetupGet_WhenInstallationsCannotBeListed_ListsTheSavedOnes(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghSuspendedInstallation(100, "octocat"), ghInstallation(200, "acme-org"))
	c.signIn(t, "setup")
	c.gh.lists(http.StatusBadGateway)

	listed, unavailable := c.setupInstallations(t)

	assert.True(t, unavailable)
	assert.Equal(t, []api.SetupInstallation{
		{ID: 100, AccountLogin: "octocat", Saved: true, Suspended: true},
		{ID: 200, AccountLogin: "acme-org", Saved: true, Suspended: false},
	}, listed)
}

// The board reads the saved state, so a suspension GitHub no longer reports
// has to be lifted there too, or the board keeps skipping the installation
// until the next sign-in.
func TestSetupGet_ASuspensionGitHubNoLongerLists_IsLiftedInTheSavedState(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghInstallation(100, "octocat"))
	c.signIn(t, "setup")
	require.NoError(t, c.store.SetInstallationSuspended(t.Context(), 100, true))
	before := c.builds.Load()

	c.setupInstallations(t)

	saved, err := c.store.Installations(t.Context())
	require.NoError(t, err)
	require.Len(t, saved, 1)
	assert.Equal(t, settingspkg.InstallationConnected, saved[0].Status)
	assert.True(t, saved[0].Enabled)
	assert.Equal(t, before+1, c.builds.Load(), "a change rebuilds the sources once")
}

func TestSetupGet_ASuspensionGitHubNowLists_IsMarkedInTheSavedState(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghInstallation(100, "octocat"))
	c.signIn(t, "setup")
	c.gh.lists(0, ghSuspendedInstallation(100, "octocat"))
	before := c.builds.Load()

	c.setupInstallations(t)

	saved, err := c.store.Installations(t.Context())
	require.NoError(t, err)
	require.Len(t, saved, 1)
	assert.Equal(t, settingspkg.InstallationSuspended, saved[0].Status)
	assert.False(t, saved[0].Enabled)
	assert.Equal(t, before+1, c.builds.Load())
}

func TestSetupGet_WhenSavedAndListedAgree_ChangesAndRebuildsNothing(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghInstallation(100, "octocat"), ghSuspendedInstallation(200, "acme-org"))
	c.signIn(t, "setup")
	before := c.builds.Load()

	c.setupInstallations(t)

	assert.Equal(t, before, c.builds.Load())
}

func TestSetupGet_OnlyTheInstallationThatDiffers_IsChanged(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghInstallation(100, "octocat"), ghInstallation(200, "acme-org"))
	c.signIn(t, "setup")
	require.NoError(t, c.store.SetInstallationSuspended(t.Context(), 100, true))
	require.NoError(t, c.store.SetInstallationSuspended(t.Context(), 200, true))
	c.gh.lists(0, ghInstallation(100, "octocat"), ghSuspendedInstallation(200, "acme-org"))

	c.setupInstallations(t)

	saved, err := c.store.Installations(t.Context())
	require.NoError(t, err)
	byID := map[int64]string{}
	for _, in := range saved {
		byID[in.ID] = in.Status
	}
	assert.Equal(t, settingspkg.InstallationConnected, byID[100])
	assert.Equal(t, settingspkg.InstallationSuspended, byID[200])
}

func TestSetupGet_AnEmptyList_LeavesTheSavedSuspensionAlone(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghInstallation(100, "octocat"))
	c.signIn(t, "setup")
	require.NoError(t, c.store.SetInstallationSuspended(t.Context(), 100, true))
	c.gh.lists(0)
	before := c.builds.Load()

	c.setupInstallations(t)

	saved, err := c.store.Installations(t.Context())
	require.NoError(t, err)
	require.Len(t, saved, 1)
	assert.Equal(t, settingspkg.InstallationSuspended, saved[0].Status)
	assert.Equal(t, before, c.builds.Load())
}

func TestSetupGet_WhenInstallationsCannotBeListed_KeepsTheSavedSuspension(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghInstallation(100, "octocat"))
	c.signIn(t, "setup")
	require.NoError(t, c.store.SetInstallationSuspended(t.Context(), 100, true))
	c.gh.lists(http.StatusBadGateway)

	c.setupInstallations(t)

	saved, err := c.store.Installations(t.Context())
	require.NoError(t, err)
	require.Len(t, saved, 1)
	assert.Equal(t, settingspkg.InstallationSuspended, saved[0].Status)
}

// The warning is the only trace of why Connections says the App is not
// installed, so it has to carry GitHub's answer.
func TestSetupGet_WhenInstallationsCannotBeListed_LogsWhyAndWhatIsSaved(t *testing.T) {
	var logs bytes.Buffer

	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghInstallation(200, "acme-org"))
	c.signIn(t, "setup")
	c.gh.lists(http.StatusForbidden)

	c.setupInstallations(t)

	assert.Contains(t, logs.String(), "could not list the user's installations")
	assert.Contains(t, logs.String(), "status 403")
	assert.Contains(t, logs.String(), "saved=1")
}

// Unlinking the account keeps the installations, so setup still lists them.
func TestSetupGet_AfterGitHubIsDisconnected_ListsTheSavedInstallations(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghInstallation(100, "octocat"), ghSuspendedInstallation(200, "acme-org"))
	c.signIn(t, "setup")
	_, err := c.store.SetInstallationHidden(t.Context(), 100, true)
	require.NoError(t, err)
	require.Equal(t, http.StatusNoContent, ghDisconnect(t, c))

	resp := doJSON(t, http.MethodGet, c.srv.URL+"/api/v1/setup", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()
	var body struct {
		GitHub struct {
			Authorized    bool                    `json:"authorized"`
			Installations []api.SetupInstallation `json:"installations"`
		} `json:"github"`
	}
	require.NoError(t, readJSON(resp, &body))

	hidden, shown := false, true
	assert.False(t, body.GitHub.Authorized)
	assert.Equal(t, []api.SetupInstallation{
		{ID: 100, AccountLogin: "octocat", Saved: true, ShowOnBoard: &hidden},
		{ID: 200, AccountLogin: "acme-org", Saved: true, Suspended: true, ShowOnBoard: &shown},
	}, body.GitHub.Installations)
}

func TestSetupGet_WithNoOAuthClientAndASavedInstallation_ListsIt(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, false)
	require.NoError(t, c.store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 100, AccountLogin: "octocat"}))

	installations, _ := c.setupInstallations(t)

	require.Len(t, installations, 1)
	assert.Equal(t, int64(100), installations[0].ID)
}
