package api_test

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (c *ghConnFixture) showOnBoard(t *testing.T, id string, body string) *http.Response {
	t.Helper()

	return doJSON(t, http.MethodPut, c.srv.URL+"/api/v1/settings/installations/"+id, body, c.cookie)
}

func signedInWithTwo(t *testing.T) *ghConnFixture {
	t.Helper()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghInstallation(100, "octocat"), ghInstallation(200, "acme-org"))
	c.signIn(t, "setup")

	return c
}

func TestInstallationShowOnBoard_Unticked_ReadsSkipThatInstallation(t *testing.T) {
	t.Parallel()

	c := signedInWithTwo(t)
	resp := c.showOnBoard(t, "200", `{"showOnBoard":false}`)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	creds, err := c.store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []int64{100}, creds.GitHubAppInstallationIDs)
}

func TestInstallationShowOnBoard_Unticked_RebuildsTheRunningSources(t *testing.T) {
	t.Parallel()

	c := signedInWithTwo(t)
	before := c.builds.Load()

	resp := c.showOnBoard(t, "200", `{"showOnBoard":false}`)
	_ = resp.Body.Close()

	assert.Greater(t, c.builds.Load(), before)
}

func TestInstallationShowOnBoard_TickedAgain_ReadsUseItAgain(t *testing.T) {
	t.Parallel()

	c := signedInWithTwo(t)
	_ = c.showOnBoard(t, "200", `{"showOnBoard":false}`).Body.Close()
	resp := c.showOnBoard(t, "200", `{"showOnBoard":true}`)
	_ = resp.Body.Close()

	creds, err := c.store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []int64{100, 200}, creds.GitHubAppInstallationIDs)
}

func TestInstallationShowOnBoard_AnUnknownInstallation_IsNotFound(t *testing.T) {
	t.Parallel()

	c := signedInWithTwo(t)
	resp := c.showOnBoard(t, "999", `{"showOnBoard":false}`)
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

func TestInstallationShowOnBoard_WithoutTheFlag_IsRejected(t *testing.T) {
	t.Parallel()

	c := signedInWithTwo(t)
	resp := c.showOnBoard(t, "200", `{}`)
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestInstallationShowOnBoard_RequiresASession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings/installations/1", `{"showOnBoard":false}`, nil)
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestInstallationShowOnBoard_ASuspensionThatLifts_KeepsItHidden(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.gh.lists(0, ghSuspendedInstallation(100, "octocat"), ghInstallation(200, "acme-org"))
	c.signIn(t, "setup")
	_ = c.showOnBoard(t, "100", `{"showOnBoard":false}`).Body.Close()

	c.gh.lists(0, ghInstallation(100, "octocat"), ghInstallation(200, "acme-org"))
	_, _ = c.setupInstallations(t)

	creds, err := c.store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []int64{200}, creds.GitHubAppInstallationIDs)
}

func TestSetupGet_SaysWhichSavedInstallationsShowOnTheBoard(t *testing.T) {
	t.Parallel()

	c := signedInWithTwo(t)
	_ = c.showOnBoard(t, "200", `{"showOnBoard":false}`).Body.Close()

	resp := doJSON(t, http.MethodGet, c.srv.URL+"/api/v1/setup", "", c.cookie)
	defer func() { _ = resp.Body.Close() }()
	var body struct {
		GitHub struct {
			Installations []struct {
				ID          int64 `json:"id"`
				ShowOnBoard *bool `json:"showOnBoard"`
			} `json:"installations"`
		} `json:"github"`
	}
	require.NoError(t, readJSON(resp, &body))

	shown := map[int64]bool{}
	for _, in := range body.GitHub.Installations {
		require.NotNil(t, in.ShowOnBoard)
		shown[in.ID] = *in.ShowOnBoard
	}
	assert.Equal(t, map[int64]bool{100: true, 200: false}, shown)
}

func TestInstallationShowOnBoard_WhenTheBoardCannotBeRebuilt_SaysSoAndKeepsTheChoice(t *testing.T) {
	t.Parallel()

	c := signedInWithTwo(t)
	// After the choice is written, the saved settings stop reading.
	_, err := c.db.ExecContext(t.Context(), `
		CREATE TRIGGER spoil_settings AFTER UPDATE ON github_app_installations
		BEGIN UPDATE settings SET hide_dependency_dashboard = 'not-sealed' WHERE id = 1; END`)
	require.NoError(t, err)

	resp := c.showOnBoard(t, "200", `{"showOnBoard":false}`)
	defer func() { _ = resp.Body.Close() }()
	var body map[string]string
	require.NoError(t, readJSON(resp, &body))

	require.Equal(t, http.StatusInternalServerError, resp.StatusCode)
	assert.Equal(t, "saved, but the board could not be rebuilt", body["error"])

	rows, err := c.store.Installations(t.Context())
	require.NoError(t, err)
	hidden := map[int64]bool{}
	for _, in := range rows {
		hidden[in.ID] = in.Hidden
	}
	assert.Equal(t, map[int64]bool{100: false, 200: true}, hidden)
}

func TestInstallationShowOnBoard_ANonNumericID_IsRejected(t *testing.T) {
	t.Parallel()

	c := signedInWithTwo(t)
	resp := c.showOnBoard(t, "acme", `{"showOnBoard":false}`)
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}
