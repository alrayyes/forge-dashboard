package api_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A Settings page holds what it last read, which can be older than what is
// saved (#5370). A save removes an installation only when it names it in
// previousGithubAppInstallationId and sends a different ID.

var (
	row100       = installationRow{ID: 100, Login: "octocat", Status: "connected", Enabled: true}
	row200       = installationRow{ID: 200, Login: "acme-org", Status: "connected", Enabled: true}
	row100Paused = installationRow{ID: 100, Login: "octocat", Status: "suspended"}
	row42        = installationRow{ID: 42, Status: "connected", Enabled: true}
)

// signedInWithTwoInstallations is a server with a GitHub App, after a sign-in
// that saved installations 100 and 200.
func signedInWithTwoInstallations(t *testing.T) *ghConnFixture {
	t.Helper()

	c := newGHConnFixture(t, true, func(d *api.Deps) { d.GitHubAppConfigured = true })
	c.signIn(t, "settings")
	require.Equal(t, []installationRow{row100, row200}, c.savedInstallations(t))

	return c
}

func (c *ghConnFixture) save(t *testing.T, body string) map[string]any {
	t.Helper()

	status, got := putSettings(t, c.srv.URL, body, c.cookie)
	require.Equal(t, http.StatusOK, status, got)

	return got
}

func TestSettingsPut_AFormThatNeverSawTheInstallation_KeepsIt(t *testing.T) {
	t.Parallel()

	tests := map[string]string{
		"no installation fields":   `{"renovateRebaseLabel":"redo"}`,
		"an empty field":           `{"githubAppInstallationId":0,"renovateRebaseLabel":"redo"}`,
		"an empty field, as saved": `{"githubAppInstallationId":0,"previousGithubAppInstallationId":0}`,
	}
	for name, body := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := signedInWithTwoInstallations(t)

			got := c.save(t, body)

			assert.Equal(t, []installationRow{row100, row200}, c.savedInstallations(t))
			assert.EqualValues(t, 100, got["githubAppInstallationId"])
		})
	}
}

func TestSettingsPut_AClearedID_RemovesThatInstallationOnce(t *testing.T) {
	t.Parallel()

	c := signedInWithTwoInstallations(t)
	const cleared = `{"githubAppInstallationId":0,"previousGithubAppInstallationId":100}`

	c.save(t, cleared)
	assert.Equal(t, []installationRow{row200}, c.savedInstallations(t))

	// The answer was lost, so the same save is sent again.
	c.save(t, cleared)
	assert.Equal(t, []installationRow{row200}, c.savedInstallations(t))
}

func TestSettingsPut_AClearedIDThatIsNoLongerFirst_RemovesThatOne(t *testing.T) {
	t.Parallel()

	c := signedInWithTwoInstallations(t)

	c.save(t, `{"githubAppInstallationId":0,"previousGithubAppInstallationId":200}`)

	assert.Equal(t, []installationRow{row100}, c.savedInstallations(t))
}

func TestSettingsPut_AStaleFormsUnchangedIDThatWasRemoved_ChangesNothing(t *testing.T) {
	t.Parallel()

	c := signedInWithTwoInstallations(t)
	c.save(t, `{"githubAppInstallationId":0,"previousGithubAppInstallationId":100}`)

	got := c.save(t, `{"githubAppInstallationId":100,"previousGithubAppInstallationId":100}`)

	assert.Equal(t, []installationRow{row200}, c.savedInstallations(t))
	assert.EqualValues(t, 200, got["githubAppInstallationId"])
}

func TestSettingsPut_AHeldIDThatHasBeenSuspended_ChangesNothing(t *testing.T) {
	t.Parallel()

	tests := map[string]string{
		"with what was saved": `{"githubAppInstallationId":100,"previousGithubAppInstallationId":100}`,
		"the ID alone":        `{"githubAppInstallationId":100}`,
	}
	for name, body := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := signedInWithTwoInstallations(t)
			require.NoError(t, c.store.SetInstallationSuspended(t.Context(), 100, true))

			got := c.save(t, body)

			assert.Equal(t, []installationRow{row100Paused, row200}, c.savedInstallations(t))
			assert.EqualValues(t, 200, got["githubAppInstallationId"])
		})
	}
}

func TestSettingsPut_AChangedID_ReplacesTheOneItWasTypedOver(t *testing.T) {
	t.Parallel()

	c := signedInWithTwoInstallations(t)
	const replaced = `{"githubAppInstallationId":42,"previousGithubAppInstallationId":100}`

	got := c.save(t, replaced)
	assert.Equal(t, []installationRow{row42, row200}, c.savedInstallations(t))
	assert.EqualValues(t, 42, got["githubAppInstallationId"])

	c.save(t, replaced)
	assert.Equal(t, []installationRow{row42, row200}, c.savedInstallations(t))
}

func TestSettingsPut_ANewIDWithNothingNamedAsPrevious_IsAddedFirst(t *testing.T) {
	t.Parallel()

	c := signedInWithTwoInstallations(t)

	got := c.save(t, `{"githubAppInstallationId":42}`)

	assert.Equal(t, []installationRow{row42, row100, row200}, c.savedInstallations(t))
	assert.EqualValues(t, 42, got["githubAppInstallationId"])
}

func TestSettingsPut_WithoutAServerApp_AnUnchangedIDThatWasRemovedIsAccepted(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.signIn(t, "settings")
	c.save(t, `{"githubAppInstallationId":0,"previousGithubAppInstallationId":100}`)

	c.save(t, `{"githubAppInstallationId":100,"previousGithubAppInstallationId":100}`)

	assert.Equal(t, []installationRow{row200}, c.savedInstallations(t))
}

func TestSettingsPut_WithoutAServerApp_ARefusedReplacementKeepsThePreviousOne(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.signIn(t, "settings")

	status, body := putSettings(t, c.srv.URL,
		`{"githubAppInstallationId":42,"previousGithubAppInstallationId":100}`, c.cookie)

	assert.Equal(t, http.StatusBadRequest, status)
	assert.Equal(t, "githubAppInstallationId", body["field"])
	assert.Equal(t, []installationRow{row100, row200}, c.savedInstallations(t))
}

func TestSettingsPut_ABadPreviousInstallationID_IsRefusedNamingIt(t *testing.T) {
	t.Parallel()

	tests := map[string]string{
		"negative":     `{"previousGithubAppInstallationId":-1}`,
		"too large":    `{"previousGithubAppInstallationId":9007199254740992}`,
		"not a number": `{"previousGithubAppInstallationId":"abc"}`,
	}
	for name, body := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := signedInWithTwoInstallations(t)

			status, got := putSettings(t, c.srv.URL, body, c.cookie)

			assert.Equal(t, http.StatusBadRequest, status)
			assert.Equal(t, "previousGithubAppInstallationId", got["field"])
		})
	}
}
