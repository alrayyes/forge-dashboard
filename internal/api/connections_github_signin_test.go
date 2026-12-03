package api_test

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// signIn runs a whole sign-in started from returnTo and answers where the
// browser was sent.
func (c *ghConnFixture) signIn(t *testing.T, returnTo string) string {
	t.Helper()

	resp := doJSON(t, http.MethodPost, c.srv.URL+"/api/v1/connections/github", `{"returnTo":"`+returnTo+`"}`, c.cookie)
	defer func() { _ = resp.Body.Close() }()
	var start struct {
		AuthorizeURL string `json:"authorizeUrl"`
	}
	require.NoError(t, readJSON(resp, &start))
	u, err := url.Parse(start.AuthorizeURL)
	require.NoError(t, err)
	c.gh.mu.Lock()
	c.gh.challenge = u.Query().Get("code_challenge")
	c.gh.mu.Unlock()

	back := c.callback(t, "code=good-code&state="+url.QueryEscape(u.Query().Get("state")))
	defer func() { _ = back.Body.Close() }()
	require.Equal(t, http.StatusSeeOther, back.StatusCode)

	return back.Header.Get("Location")
}

type installationRow struct {
	ID      int64
	Login   string
	Status  string
	Enabled bool
}

func (c *ghConnFixture) savedInstallations(t *testing.T) []installationRow {
	t.Helper()

	stored, err := c.store.Installations(t.Context())
	require.NoError(t, err)

	var out []installationRow
	for _, in := range stored {
		out = append(out, installationRow{ID: in.ID, Login: in.AccountLogin, Status: in.Status, Enabled: in.Enabled})
	}

	return out
}

// setupSaved is what GET /api/v1/setup, the read behind both pages' "Check
// again", says of each installation, and whether it could list them.
func (c *ghConnFixture) setupSaved(t *testing.T) (saved []bool, unavailable bool) {
	t.Helper()

	resp := doJSON(t, http.MethodGet, c.srv.URL+"/api/v1/setup", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var body struct {
		GitHub struct {
			Installations []struct {
				Saved bool `json:"saved"`
			} `json:"installations"`
			InstallationsUnavailable bool `json:"installationsUnavailable"`
		} `json:"github"`
	}
	require.NoError(t, readJSON(resp, &body))
	for _, in := range body.GitHub.Installations {
		saved = append(saved, in.Saved)
	}

	return saved, body.GitHub.InstallationsUnavailable
}

func TestGitHubSignIn_SavesTheInstallationsTheAccountAlreadyHas(t *testing.T) {
	t.Parallel()

	for _, returnTo := range []string{"setup", "settings"} {
		t.Run(returnTo, func(t *testing.T) {
			t.Parallel()

			c := newGHConnFixture(t, true)

			assert.NotContains(t, c.signIn(t, returnTo), "error=")
			assert.Equal(t, []installationRow{
				{ID: 100, Login: "octocat", Status: "connected", Enabled: true},
				{ID: 200, Login: "acme-org", Status: "connected", Enabled: true},
			}, c.savedInstallations(t))
			saved, unavailable := c.setupSaved(t)
			assert.Equal(t, []bool{true, true}, saved)
			assert.False(t, unavailable)
		})
	}
}

func TestGitHubSignIn_ASuspendedInstallationIsSavedAsSuspended(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	suspended := ghInstallation(100, "octocat")
	suspended["suspended_at"] = "2026-01-02T03:04:05Z"
	c.gh.lists(0, suspended)

	c.signIn(t, "setup")

	assert.Equal(t, []installationRow{{ID: 100, Login: "octocat", Status: "suspended", Enabled: false}}, c.savedInstallations(t))
}

func TestGitHubSignIn_Again_KeepsADisabledInstallationDisabled(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.signIn(t, "setup")
	_, err := c.db.ExecContext(t.Context(), `UPDATE github_app_installations SET enabled = 0`)
	require.NoError(t, err)

	c.signIn(t, "setup")

	rows := c.savedInstallations(t)
	require.Len(t, rows, 2)
	for _, row := range rows {
		assert.False(t, row.Enabled, "installation %d", row.ID)
	}
}

func TestGitHubSignIn_WithNoInstallation_SavesNothing(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0)

	assert.Equal(t, "/setup", c.signIn(t, "setup"))
	assert.Empty(t, c.savedInstallations(t))
	saved, unavailable := c.setupSaved(t)
	assert.Empty(t, saved)
	assert.False(t, unavailable)
}

func TestGitHubSignIn_WhenInstallationsCannotBeListed_LinksTheAccountAndSaysSo(t *testing.T) {
	t.Parallel()

	for returnTo, location := range map[string]string{
		"setup":    "/setup?error=installations_unavailable",
		"settings": "/settings.html?error=installations_unavailable&forge=github#connections",
	} {
		t.Run(returnTo, func(t *testing.T) {
			t.Parallel()

			c := newGHConnFixture(t, true)
			c.gh.lists(http.StatusBadGateway)
			before := c.builds.Load()

			assert.Equal(t, location, c.signIn(t, returnTo))
			assert.Equal(t, 1, c.rows(t))
			assert.Greater(t, c.builds.Load(), before)
			assert.Empty(t, c.savedInstallations(t))
		})
	}
}

func TestGitHubSignIn_WhenInstallationsCannotBeSaved_LinksTheAccountAndSaysSo(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	_, err := c.db.ExecContext(t.Context(), `DROP TABLE github_app_installations`)
	require.NoError(t, err)

	assert.Equal(t, "/setup?error=installations_unavailable", c.signIn(t, "setup"))
	assert.Equal(t, 1, c.rows(t))
}

// "Check again" on the setup page and in Settings only reads GET /api/v1/setup,
// so after either sign-in failed to list, that read has to save what it lists.
func TestSetup_AfterASignInThatCouldNotListInstallations_SavesThemOnceItCan(t *testing.T) {
	t.Parallel()

	for _, returnTo := range []string{"setup", "settings"} {
		t.Run(returnTo, func(t *testing.T) {
			t.Parallel()

			c := newGHConnFixture(t, true)
			c.gh.lists(http.StatusBadGateway)
			c.signIn(t, returnTo)

			saved, unavailable := c.setupSaved(t)
			assert.Empty(t, saved)
			assert.True(t, unavailable)
			assert.Empty(t, c.savedInstallations(t))

			c.gh.lists(0, ghInstallation(100, "octocat"))
			before := c.builds.Load()

			saved, unavailable = c.setupSaved(t)

			assert.Equal(t, []bool{true}, saved)
			assert.False(t, unavailable)
			assert.Len(t, c.savedInstallations(t), 1)
			assert.Equal(t, before+1, c.builds.Load())

			c.setupSaved(t)
			assert.Equal(t, before+1, c.builds.Load(), "a later read rebuilds nothing")
		})
	}
}

// "Check again" is how an installation an owner approved after the sign-in gets
// here: GitHub sends no redirect for it, and the App's webhook is usually off.
func TestSetup_AnInstallationListedSinceTheSignIn_IsSavedOnce(t *testing.T) {
	t.Parallel()

	tests := map[string][]map[string]any{
		"beside one already there": {ghInstallation(100, "octocat")},
		"the first one":            {},
	}
	for name, before := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newGHConnFixture(t, true)
			c.gh.lists(0, before...)
			c.signIn(t, "setup")
			c.gh.lists(0, append(before, ghInstallation(200, "acme-org"))...)
			builds := c.builds.Load()

			saved, _ := c.setupSaved(t)

			assert.NotContains(t, saved, false)
			assert.Contains(t, c.savedInstallations(t), installationRow{ID: 200, Login: "acme-org", Status: "connected", Enabled: true})
			assert.Equal(t, builds+1, c.builds.Load())
			assert.Contains(t, c.built.Load().GitHubAppInstallationIDs, int64(200))

			c.setupSaved(t)
			assert.Equal(t, builds+1, c.builds.Load(), "a later read rebuilds nothing")
		})
	}
}

// The form sends back the ID it shows with every save, so one a read adds must
// not take its place.
func TestSetup_ANewlyListedInstallation_LeavesTheFirstOneFirst(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghInstallation(200, "acme-org"))
	c.signIn(t, "setup")
	c.gh.lists(0, ghInstallation(100, "octocat"), ghInstallation(200, "acme-org"))

	c.setupSaved(t)

	assert.Equal(t, int64(200), getSettings(t, c.srv.URL, c.cookie).GitHubAppInstallationID)
}

func TestSetup_ANewlyListedSuspendedInstallation_IsSavedAsSuspended(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0)
	c.signIn(t, "setup")
	suspended := ghInstallation(100, "octocat")
	suspended["suspended_at"] = "2026-01-02T03:04:05Z"
	c.gh.lists(0, suspended)

	c.setupSaved(t)

	assert.Equal(t, []installationRow{{ID: 100, Login: "octocat", Status: "suspended", Enabled: false}}, c.savedInstallations(t))
}

// removals are the ways a saved installation is taken away here.
var removals = map[string]func(*testing.T, *ghConnFixture){
	"cleared in Settings": func(t *testing.T, c *ghConnFixture) {
		t.Helper()
		status, _ := putSettings(t, c.srv.URL, `{"githubAppInstallationId":0,"previousGithubAppInstallationId":100}`, c.cookie)
		require.Equal(t, http.StatusOK, status)
	},
	"replaced in Settings": func(t *testing.T, c *ghConnFixture) {
		t.Helper()
		status, _ := putSettings(t, c.srv.URL, `{"githubAppInstallationId":200,"previousGithubAppInstallationId":100}`, c.cookie)
		require.Equal(t, http.StatusOK, status)
	},
	"deleted on GitHub": func(t *testing.T, c *ghConnFixture) {
		t.Helper()
		require.NoError(t, c.store.RemoveInstallation(t.Context(), 100))
	},
}

func TestSetup_ARemovedInstallation_StaysRemoved(t *testing.T) {
	t.Parallel()

	for name, remove := range removals {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newGHConnFixture(t, true)
			c.signIn(t, "setup")
			remove(t, c)
			builds := c.builds.Load()

			saved, _ := c.setupSaved(t)

			assert.Equal(t, []bool{false, true}, saved)
			assert.Equal(t, builds, c.builds.Load())

			c.gh.lists(0, ghInstallation(100, "octocat"), ghInstallation(200, "acme-org"), ghInstallation(300, "octo-org"))
			saved, _ = c.setupSaved(t)
			assert.Equal(t, []bool{false, true, true}, saved, "a new one is still saved")
		})
	}
}

// The Setup URL saves an installation without a setup read ever having listed it.
func TestSetup_AnInstallationRemovedBeforeAnyReadListedIt_StaysRemoved(t *testing.T) {
	t.Parallel()

	for name, remove := range removals {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			// Settings takes a new ID only where the App is configured.
			c := newGHConnFixture(t, true, func(d *api.Deps) { d.GitHubAppConfigured = true })
			c.gh.lists(0)
			c.signIn(t, "setup")
			require.NoError(t, c.store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 100, AccountLogin: "octocat"}))
			remove(t, c)
			c.gh.lists(0, ghInstallation(100, "octocat"))

			saved, _ := c.setupSaved(t)

			assert.Equal(t, []bool{false}, saved)
		})
	}
}

// A database from a release that recorded no listing can't say whether an
// unsaved installation is new or was removed, so the first read saves none.
func TestSetup_TheFirstListingOfAnUpgradedDatabase_SavesNothing(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.signIn(t, "setup")
	for _, statement := range []string{
		`DELETE FROM github_app_installations WHERE installation_id = 100`,
		`DELETE FROM github_app_known_installations`,
		`DELETE FROM github_app_listing`,
	} {
		_, err := c.db.ExecContext(t.Context(), statement)
		require.NoError(t, err)
	}

	saved, _ := c.setupSaved(t)
	assert.Equal(t, []bool{false, true}, saved)
	saved, _ = c.setupSaved(t)
	assert.Equal(t, []bool{false, true}, saved)

	c.gh.lists(0, ghInstallation(100, "octocat"), ghInstallation(200, "acme-org"), ghInstallation(300, "octo-org"))
	saved, _ = c.setupSaved(t)
	assert.Equal(t, []bool{false, true, true}, saved)
}

func TestSetup_ARemovalWhileAReadListsInstallations_Wins(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.signIn(t, "setup")
	h := newHold(t)
	c.gh.holdInstallations.Store(h)

	read := send(t, authed(t, http.MethodGet, c.srv.URL+"/api/v1/setup", c.cookie))
	entered(t, h, read)
	removals["cleared in Settings"](t, c)
	h.letGo()
	<-read

	assert.Equal(t, []installationRow{{ID: 200, Login: "acme-org", Status: "connected", Enabled: true}}, c.savedInstallations(t))
}

// Signing in saves everything GitHub lists, one removed here included.
func TestSetup_AfterADisconnectAndASignIn_ANewInstallationIsStillSaved(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.signIn(t, "setup")
	removals["cleared in Settings"](t, c)
	require.Equal(t, http.StatusNoContent, ghDisconnect(t, c))
	c.gh.lists(0, ghInstallation(100, "octocat"))
	c.signIn(t, "setup")
	c.gh.lists(0, ghInstallation(100, "octocat"), ghInstallation(300, "octo-org"))

	saved, _ := c.setupSaved(t)

	assert.Equal(t, []bool{true, true}, saved)
}

func TestSetup_ANewInstallationThatCannotBeSaved_IsTriedAgain(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0)
	c.signIn(t, "setup")
	c.gh.lists(0, ghInstallation(100, "octocat"))
	_, err := c.db.ExecContext(t.Context(), `CREATE TRIGGER refuse_installation
		BEFORE INSERT ON github_app_installations BEGIN SELECT RAISE(ABORT, 'refused'); END`)
	require.NoError(t, err)
	builds := c.builds.Load()

	saved, unavailable := c.setupSaved(t)

	assert.Equal(t, []bool{false}, saved)
	assert.False(t, unavailable)
	assert.Equal(t, builds, c.builds.Load())

	_, err = c.db.ExecContext(t.Context(), `DROP TRIGGER refuse_installation`)
	require.NoError(t, err)

	saved, _ = c.setupSaved(t)
	assert.Equal(t, []bool{true}, saved)
}

func TestGitHubSignIn_ADisconnectWhileInstallationsAreListedStoresNone(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	state := c.begin(t)
	h := newHold(t)
	c.gh.holdInstallations.Store(h)

	signedIn := send(t, authed(t, http.MethodGet,
		c.srv.URL+"/api/v1/connections/github/callback?code=good-code&state="+url.QueryEscape(state), c.cookie))
	entered(t, h, signedIn)
	require.Equal(t, http.StatusNoContent, ghDisconnect(t, c))
	h.letGo()
	<-signedIn

	assert.Empty(t, c.savedInstallations(t))
}

// On a new server nothing has saved any settings yet. The board and the
// Settings form still have to see what the sign-in saved, or the form
// would open without the installation.
func TestGitHubSignIn_BeforeAnySettingsAreSaved_TheBoardAndSettingsSeeTheInstallations(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)

	c.signIn(t, "setup")

	built := c.built.Load()
	require.NotNil(t, built)
	assert.Equal(t, []int64{100, 200}, built.GitHubAppInstallationIDs)
	assert.Equal(t, int64(100), getSettings(t, c.srv.URL, c.cookie).GitHubAppInstallationID)
}

// A server with no App key can't read with an installation, but a sign-in can
// still have saved one. The Settings form sends it back with every save.
func TestSettingsPut_TheSavedInstallationIDSentBackWithoutAServerApp_IsAccepted(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.signIn(t, "setup")

	same := doJSON(t, http.MethodPut, c.srv.URL+"/api/v1/settings", `{"githubAppInstallationId":100}`, c.cookie)
	defer func() { _ = same.Body.Close() }()
	assert.Equal(t, http.StatusOK, same.StatusCode, connBodyText(t, same))

	other := doJSON(t, http.MethodPut, c.srv.URL+"/api/v1/settings", `{"githubAppInstallationId":42}`, c.cookie)
	defer func() { _ = other.Body.Close() }()
	assert.Equal(t, http.StatusBadRequest, other.StatusCode)
}

// A save rebuilds the sources, and the form sends only the first installation's
// ID back with it. Every enabled installation still has to be read (#5362).
func TestSettingsPut_RebuildsTheSourcesWithEveryEnabledInstallation(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		suspended []int64
		want      []int64
	}{
		"both enabled": {want: []int64{100, 200}},
		"one disabled": {suspended: []int64{200}, want: []int64{100}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newGHConnFixture(t, true)
			c.signIn(t, "setup")
			for _, id := range tt.suspended {
				require.NoError(t, c.store.SetInstallationSuspended(t.Context(), id, true))
			}
			c.built.Store(nil) // so only the save's build is looked at

			resp := doJSON(t, http.MethodPut, c.srv.URL+"/api/v1/settings", `{"githubAppInstallationId":100}`, c.cookie)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusOK, resp.StatusCode)

			built := c.built.Load()
			require.NotNil(t, built)
			assert.Equal(t, tt.want, built.GitHubAppInstallationIDs)
		})
	}
}

func TestGitHubSignIn_AfterAnUnsuspend_LiftsTheSavedSuspension(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	suspended := ghInstallation(100, "octocat")
	suspended["suspended_at"] = "2026-01-02T03:04:05Z"
	c.gh.lists(0, suspended)
	c.signIn(t, "setup")

	c.gh.lists(0, ghInstallation(100, "octocat"))
	c.signIn(t, "setup")

	assert.Equal(t, []installationRow{{ID: 100, Login: "octocat", Status: "connected", Enabled: true}}, c.savedInstallations(t))
	assert.Equal(t, []int64{100}, c.built.Load().GitHubAppInstallationIDs)
}

func TestSetup_WhenInstallationsStillCannotBeSaved_AnswersAndTriesAgain(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	_, err := c.db.ExecContext(t.Context(), `CREATE TRIGGER refuse_installation
		BEFORE INSERT ON github_app_installations BEGIN SELECT RAISE(ABORT, 'refused'); END`)
	require.NoError(t, err)
	c.signIn(t, "setup")
	before := c.builds.Load()

	saved, unavailable := c.setupSaved(t)

	assert.Equal(t, []bool{false, false}, saved)
	assert.False(t, unavailable)
	assert.Equal(t, before, c.builds.Load())

	_, err = c.db.ExecContext(t.Context(), `DROP TRIGGER refuse_installation`)
	require.NoError(t, err)

	saved, _ = c.setupSaved(t)

	assert.Equal(t, []bool{true, true}, saved)
}

func TestSetup_ADisconnectWhileAReadListsInstallationsStoresNone(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(http.StatusBadGateway)
	c.signIn(t, "setup")
	c.gh.lists(0, ghInstallation(100, "octocat"))
	h := newHold(t)
	c.gh.holdInstallations.Store(h)

	read := send(t, authed(t, http.MethodGet, c.srv.URL+"/api/v1/setup", c.cookie))
	entered(t, h, read)
	require.Equal(t, http.StatusNoContent, ghDisconnect(t, c))
	h.letGo()
	<-read

	assert.Empty(t, c.savedInstallations(t))
}

// The read that saves is the only one that rebuilds, so a browser leaving the
// page meanwhile mustn't cancel the rebuild.
func TestSetup_AReaderLeavingAfterTheSave_StillRebuildsTheSources(t *testing.T) {
	t.Parallel()

	var service *dashboard.Service
	c := newGHConnFixture(t, true, func(d *api.Deps) { service = d.Service })
	c.gh.lists(http.StatusBadGateway)
	c.signIn(t, "setup")
	c.gh.lists(0, ghInstallation(100, "octocat"))
	before := c.builds.Load()

	listing := newHold(t)
	c.gh.holdInstallations.Store(listing)
	ctx, leave := context.WithCancel(t.Context())
	defer leave()
	read := send(t, authed(t, http.MethodGet, c.srv.URL+"/api/v1/setup", c.cookie).WithContext(ctx))
	entered(t, listing, read)

	// Another rebuild starts, so the read's own has to wait for it. The read
	// is past its own look at the service by now.
	busy := newHold(t)
	go service.EnsureFrom(context.Background(), func() ([]dashboard.Source, bool) {
		busy.wait()

		return nil, false
	})
	<-busy.entered
	listing.letGo()

	require.Eventually(t, func() bool { return len(c.savedInstallations(t)) == 1 }, 5*time.Second, 10*time.Millisecond)
	leave()
	<-read
	// Long enough for the server to notice the connection closed.
	time.Sleep(200 * time.Millisecond)
	busy.letGo()

	assert.Eventually(t, func() bool { return c.builds.Load() == before+1 }, 2*time.Second, 10*time.Millisecond)
}

// clearFirstInstallation signs in to an account with two installations, clears
// the saved ID, and answers the response to that save.
func clearFirstInstallation(t *testing.T) (*ghConnFixture, map[string]any) {
	t.Helper()

	c := newGHConnFixture(t, true)
	c.signIn(t, "settings")
	require.Equal(t, int64(100), getSettings(t, c.srv.URL, c.cookie).GitHubAppInstallationID)
	status, body := putSettings(t, c.srv.URL, `{"githubAppInstallationId":0,"previousGithubAppInstallationId":100}`, c.cookie)
	require.Equal(t, http.StatusOK, status)

	return c, body
}

func TestSettingsPut_ClearingTheInstallationID_AnswersTheOneStillSaved(t *testing.T) {
	t.Parallel()

	c, body := clearFirstInstallation(t)

	next := getSettings(t, c.srv.URL, c.cookie).GitHubAppInstallationID
	require.Equal(t, int64(200), next)
	assert.EqualValues(t, next, body["githubAppInstallationId"])
}

func TestSettingsPut_SendingBackTheAnsweredInstallationID_RemovesNoOther(t *testing.T) {
	t.Parallel()

	c, body := clearFirstInstallation(t)

	status, _ := putSettings(t, c.srv.URL,
		fmt.Sprintf(`{"githubAppInstallationId":%v,"renovateRebaseLabel":"redo"}`, body["githubAppInstallationId"]), c.cookie)

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, []installationRow{
		{ID: 200, Login: "acme-org", Status: "connected", Enabled: true},
	}, c.savedInstallations(t))
}
