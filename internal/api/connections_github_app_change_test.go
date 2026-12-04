package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// runningSaved makes the board run as the saved app (ID 222), with the server's
// own app (ID 111) as what removing it leaves, or none.
func runningSaved(withServerApp bool) func(*api.Deps) {
	return func(d *api.Deps) {
		d.GitHubAppConfigured, d.GitHubAppID, d.GitHubAppSource = true, 222, "saved"
		d.GitHubAppClientID = "gh-id"

		if withServerApp {
			d.GitHubServerApp = api.ServerGitHubApp{ID: 111, ClientID: "Iv1.server", Slug: "server-app"}
		}
	}
}

// appChangeFixture is a board running as the saved app, signed in, with two
// installations, a pasted token and the dashboard's webhook token and secret.
func appChangeFixture(t *testing.T, opt func(*api.Deps)) *ghConnFixture {
	t.Helper()

	c := newGHConnFixture(t, true, opt)
	require.NoError(t, c.store.SaveGitHubApp(t.Context(), savedApp()))
	c.connect(t)
	require.NoError(t, c.store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 100, AccountLogin: "octocat"}))
	require.NoError(t, c.store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 200, AccountLogin: "acme-org"}))
	status, _ := putSettings(t, c.srv.URL, `{"githubToken":"pasted","githubUsername":"octocat"}`, c.cookie)
	require.Equal(t, http.StatusOK, status)
	_, err := c.db.ExecContext(t.Context(), `UPDATE settings SET webhook_token = 'hook-token', webhook_secret = 'hook-secret'`)
	require.NoError(t, err)

	return c
}

func (c *ghConnFixture) removeApp(t *testing.T) (api.GitHubAppChange, string) {
	t.Helper()

	resp := doJSON(t, http.MethodDelete, c.srv.URL+appURL, "", c.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	raw := readAll(t, resp)

	var change api.GitHubAppChange
	require.NoError(t, json.Unmarshal([]byte(raw), &change))

	return change, raw
}

func (c *ghConnFixture) requireKept(t *testing.T) {
	t.Helper()

	got, err := c.store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, [2]string{"pasted", "octocat"}, [2]string{got.GitHubToken, got.GitHubUsername}, "the personal access token")
	assert.Equal(t, [2]string{"hook-token", "hook-secret"}, [2]string{got.WebhookToken, got.WebhookSecret})
}

func (c *ghConnFixture) grantCount() int {
	c.gh.mu.Lock()
	defer c.gh.mu.Unlock()

	return c.gh.grants
}

func TestGitHubApp_Delete_ADifferentAppForgetsTheOldOnesSignInAndInstallations(t *testing.T) {
	t.Parallel()

	c := appChangeFixture(t, runningSaved(true))

	change, raw := c.removeApp(t)

	assert.True(t, change.SignInRemoved)
	require.NotNil(t, change.Revoked)
	assert.True(t, *change.Revoked)
	assert.Equal(t, 1, c.grantCount())
	assert.Zero(t, c.rows(t), "the sign-in")
	assert.Empty(t, c.installationRows(t))
	c.requireKept(t)
	assert.NotContains(t, raw, "gh-secret")
	assert.NotContains(t, raw, "CLIENT-SECRET-VALUE")
	assert.NotContains(t, raw, "ghu_")
	assert.NotContains(t, raw, "ghr_")
}

func TestGitHubApp_Delete_WithNoAppLeft_ForgetsThemToo(t *testing.T) {
	t.Parallel()

	c := appChangeFixture(t, runningSaved(false))

	change, _ := c.removeApp(t)

	assert.True(t, change.SignInRemoved)
	assert.Zero(t, c.rows(t))
	assert.Empty(t, c.installationRows(t))
	assert.Nil(t, change.Status.App)
}

func TestGitHubApp_Delete_RevokesWithTheOldAppsSecretBeforeRemovingAnything(t *testing.T) {
	t.Parallel()

	c := appChangeFixture(t, runningSaved(true))
	h := newHold(t)
	c.gh.holdGrant.Store(h)

	got := send(t, authed(t, http.MethodDelete, c.srv.URL+appURL, c.cookie))
	entered(t, h, got)

	assert.Equal(t, 1, c.rows(t), "still linked while GitHub is asked")
	assert.Len(t, c.installationRows(t), 2)

	_, found, err := c.store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.True(t, found, "the old app's secret is still there to revoke with")

	h.letGo()
	assert.Equal(t, http.StatusOK, (<-got).status)
	assert.Zero(t, c.rows(t))
}

func TestGitHubApp_Delete_WhenRevokingFails_StillChangesAndSaysSo(t *testing.T) {
	t.Parallel()

	c := appChangeFixture(t, runningSaved(true))
	c.gh.mu.Lock()
	c.gh.grantCode = http.StatusInternalServerError
	c.gh.mu.Unlock()

	change, _ := c.removeApp(t)

	assert.True(t, change.SignInRemoved)
	require.NotNil(t, change.Revoked)
	assert.False(t, *change.Revoked)
	assert.Zero(t, c.rows(t))
	assert.Empty(t, c.installationRows(t))
	c.requireKept(t)

	_, found, err := c.store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, found, "the saved app is removed all the same")
}

func TestGitHubApp_Delete_WithNoSignInToRevoke_ReportsNullNotFailure(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true, runningSaved(true))
	require.NoError(t, c.store.SaveGitHubApp(t.Context(), savedApp()))
	require.NoError(t, c.store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 100, AccountLogin: "octocat"}))

	change, _ := c.removeApp(t)

	assert.True(t, change.SignInRemoved)
	assert.Nil(t, change.Revoked)
	assert.Zero(t, c.grantCount())
	assert.Empty(t, c.installationRows(t))
}

func TestGitHubApp_Delete_CancelsASignInUnderWay(t *testing.T) {
	t.Parallel()

	c := appChangeFixture(t, runningSaved(true))
	state := c.begin(t)

	c.removeApp(t)

	resp := c.callback(t, "code=good-code&state="+state)
	defer func() { _ = resp.Body.Close() }()
	assert.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Zero(t, c.rows(t), "the late sign-in stored nothing")
}

func TestGitHubApp_Delete_TheSameAppIDLeftAfterwards_KeepsTheSignIn(t *testing.T) {
	t.Parallel()

	c := appChangeFixture(t, func(d *api.Deps) {
		runningSaved(false)(d)
		d.GitHubServerApp = api.ServerGitHubApp{ID: 222, ClientID: "gh-id", Slug: "same"}
	})

	change, _ := c.removeApp(t)

	assert.False(t, change.SignInRemoved)
	assert.Nil(t, change.Revoked)
	assert.Zero(t, c.grantCount())
	assert.Equal(t, 1, c.rows(t))
	assert.Len(t, c.installationRows(t), 2)
}

func TestGitHubApp_Delete_ASavedAppThatIsNotRunningYet_KeepsTheSignIn(t *testing.T) {
	t.Parallel()

	c := appChangeFixture(t, func(d *api.Deps) {
		d.GitHubAppConfigured, d.GitHubAppID, d.GitHubAppSource = true, 111, "server"
		d.GitHubServerApp = api.ServerGitHubApp{ID: 111, ClientID: "Iv1.server", Slug: "server-app"}
	})

	change, _ := c.removeApp(t)

	assert.False(t, change.SignInRemoved, "the board runs as the server's app, which stays")
	assert.Equal(t, 1, c.rows(t))
	assert.Len(t, c.installationRows(t), 2)

	_, found, err := c.store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, found)
}
