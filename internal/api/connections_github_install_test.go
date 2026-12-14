package api_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (c *ghConnFixture) installed(t *testing.T, query string) *http.Response {
	t.Helper()

	req, err := http.NewRequest(http.MethodGet, c.srv.URL+"/api/v1/connections/github/installed?"+query, nil)
	require.NoError(t, err)
	req.AddCookie(c.cookie)
	client := testClient(t)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })

	return resp
}

func (c *ghConnFixture) installationRows(t *testing.T) []int64 {
	t.Helper()

	rows, err := c.db.QueryContext(t.Context(), `SELECT installation_id FROM github_app_installations ORDER BY position`)
	require.NoError(t, err)
	defer func() { _ = rows.Close() }()

	var ids []int64
	for rows.Next() {
		var id int64
		require.NoError(t, rows.Scan(&id))
		ids = append(ids, id)
	}
	require.NoError(t, rows.Err())

	return ids
}

func TestGitHubInstalled_AnIDInTheUsersInstallations_IsStoredWithItsAccountAndRedirects(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)

	resp := c.installed(t, "installation_id=200&setup_action=install")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, "/setup", resp.Header.Get("Location"))
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Equal(t, []int64{200}, c.installationRows(t))

	var login string
	require.NoError(t, c.db.QueryRowContext(t.Context(), `SELECT account_login FROM github_app_installations`).Scan(&login))
	assert.Equal(t, "acme-org", login)
}

func TestGitHubInstalled_AnUpdateOfAKnownInstallation_KeepsOneRow(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)
	first := c.installed(t, "installation_id=100&setup_action=install")
	_ = first.Body.Close()

	resp := c.installed(t, "installation_id=100&setup_action=update")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, []int64{100}, c.installationRows(t))
}

func TestGitHubInstalled_AKnownSuspendedOrDisabledInstallation_KeepsItsStatusAndEnabled(t *testing.T) {
	t.Parallel()

	for name, prepare := range map[string]func(*testing.T, *ghConnFixture){
		"suspended": func(t *testing.T, c *ghConnFixture) {
			t.Helper()
			_, err := c.db.ExecContext(t.Context(), `UPDATE github_app_installations SET enabled = 0, status = 'suspended'`)
			require.NoError(t, err)
		},
		"disabled": func(t *testing.T, c *ghConnFixture) {
			t.Helper()
			_, err := c.db.ExecContext(t.Context(), `UPDATE github_app_installations SET enabled = 0`)
			require.NoError(t, err)
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newGHConnFixture(t, true)
			c.connect(t)
			first := c.installed(t, "installation_id=100&setup_action=install")
			_ = first.Body.Close()
			prepare(t, c)
			var status string
			require.NoError(t, c.db.QueryRowContext(t.Context(), `SELECT status FROM github_app_installations`).Scan(&status))

			resp := c.installed(t, "installation_id=100&setup_action=update")
			_ = resp.Body.Close()

			var gotStatus string
			var enabled bool
			require.NoError(t, c.db.QueryRowContext(t.Context(), `SELECT status, enabled FROM github_app_installations`).Scan(&gotStatus, &enabled))
			assert.Equal(t, status, gotStatus)
			assert.False(t, enabled)
		})
	}
}

func TestGitHubInstalled_AnIDNotInTheUsersInstallations_StoresNothing(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)

	resp := c.installed(t, "installation_id=999&setup_action=install")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "installation_unverified", setupErrorOf(t, resp))
	assert.Empty(t, c.installationRows(t))
}

func TestGitHubInstalled_ARequestForApproval_SendsTheBrowserBackToSayWaiting(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)

	resp := c.installed(t, "setup_action=request")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, "/setup?install=requested", resp.Header.Get("Location"))
	assert.Empty(t, c.installationRows(t))
}

func TestGitHubInstalled_BadInput_StoresNothing(t *testing.T) {
	t.Parallel()

	for name, query := range map[string]string{
		"no id":         "setup_action=install",
		"a text id":     "installation_id=abc&setup_action=install",
		"a negative id": "installation_id=-1&setup_action=install",
		"a zero id":     "installation_id=0&setup_action=install",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newGHConnFixture(t, true)
			c.connect(t)

			resp := c.installed(t, query)
			defer func() { _ = resp.Body.Close() }()

			assert.Equal(t, "installation_unverified", setupErrorOf(t, resp))
			assert.Empty(t, c.installationRows(t))
		})
	}
}

func TestGitHubInstalled_WithoutAConnectedAccount_StoresNothing(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)

	resp := c.installed(t, "installation_id=100&setup_action=install")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "not_connected", setupErrorOf(t, resp))
	assert.Empty(t, c.installationRows(t))
}

func TestGitHubInstalled_SavingAnInstallation_RebuildsTheRunningSources(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)
	before := c.builds.Load()

	resp := c.installed(t, "installation_id=200&setup_action=install")
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Greater(t, c.builds.Load(), before)
}

func TestGitHubInstalled_AStoreError_AnswersAnErrorAndRebuildsNothing(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)
	_, err := c.db.ExecContext(t.Context(), `DROP TABLE github_app_installations`)
	require.NoError(t, err)
	before := c.builds.Load()

	resp := c.installed(t, "installation_id=200&setup_action=install")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "save_failed", setupErrorOf(t, resp))
	assert.Equal(t, before, c.builds.Load())
}

func TestGitHubInstalled_WithoutAnOAuthClient_SaysNotConnected(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, false)

	resp := c.installed(t, "installation_id=100&setup_action=install")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "not_connected", setupErrorOf(t, resp))
	assert.Empty(t, c.installationRows(t))
}

const settingsConnections = "/settings.html#connections"

// finishedBoard is a connected board that has an installation saved already,
// so GitHub's next return to the Setup URL is a change, not first-time setup.
func finishedBoard(t *testing.T) *ghConnFixture {
	t.Helper()

	c := newGHConnFixture(t, true)
	c.connect(t)
	first := c.installed(t, "installation_id=100&setup_action=install")
	_ = first.Body.Close()

	return c
}

func TestGitHubInstalled_ABoardWithAnInstallation_ReturnsToSettingsAfterAChange(t *testing.T) {
	t.Parallel()

	c := finishedBoard(t)

	resp := c.installed(t, "installation_id=100&setup_action=update")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, settingsConnections, resp.Header.Get("Location"))
}

func TestGitHubInstalled_ABoardWithAnInstallation_ReturnsToSettingsAfterAnotherInstall(t *testing.T) {
	t.Parallel()

	c := finishedBoard(t)

	resp := c.installed(t, "installation_id=200&setup_action=install")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, settingsConnections, resp.Header.Get("Location"))
}

func TestGitHubInstalled_WhenTheInstallationsCannotBeRead_KeepsTheSetupPage(t *testing.T) {
	t.Parallel()

	c := finishedBoard(t)
	_, err := c.db.ExecContext(t.Context(), `DROP TABLE github_app_installations`)
	require.NoError(t, err)

	resp := c.installed(t, "installation_id=200&setup_action=install")
	defer func() { _ = resp.Body.Close() }()

	assert.True(t, strings.HasPrefix(resp.Header.Get("Location"), "/setup"), resp.Header.Get("Location"))
}

func TestGitHubInstalled_ABoardLinkedToForgejo_ReturnsToSettingsAfterItsFirstInstall(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.connect(t)
	_, err := c.db.ExecContext(t.Context(), `INSERT INTO oauth_tokens (forge, token, updated_at) VALUES ('forgejo', 'x', CURRENT_TIMESTAMP)`)
	require.NoError(t, err)

	resp := c.installed(t, "installation_id=200&setup_action=install")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, settingsConnections, resp.Header.Get("Location"))
}

func TestGitHubInstalled_ABoardWithAnInstallation_ShowsAPendingApprovalOnSettings(t *testing.T) {
	t.Parallel()

	c := finishedBoard(t)

	resp := c.installed(t, "setup_action=request")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "/settings.html?install=requested#connections", resp.Header.Get("Location"))
}

func TestGitHubInstalled_ABoardWithAnInstallation_ShowsAnErrorOnSettings(t *testing.T) {
	t.Parallel()

	c := finishedBoard(t)

	resp := c.installed(t, "installation_id=999&setup_action=install")
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, "/settings.html?error=installation_unverified&forge=github#connections", resp.Header.Get("Location"))
}

func TestGitHubInstalled_AFailedInstallBackOnSettings_IsRecordedUnderItsErrorCode(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	c := newGHConnFixture(t, true, func(d *api.Deps) { d.ServerEvents = sink })
	c.connect(t)
	first := c.installed(t, "installation_id=100&setup_action=install")
	_ = first.Body.Close()
	resp := c.installed(t, "installation_id=999&setup_action=install")
	_ = resp.Body.Close()

	events := waitAuth(t, sink, "installations", 2)

	assert.Equal(t, "installation_unverified", events[1].Code)
}
