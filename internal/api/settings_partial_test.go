package api_test

import (
	"bufio"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const everySetting = `{"githubToken":"ghp_one","githubUsername":"octocat",` +
	`"forgejoUrl":"https://git.example.com","forgejoToken":"fj_one","forgejoUsername":"alice",` +
	`"renovateRebaseLabel":"again","renovateAuthors":["mend-bot"],` +
	`"hideDependencyDashboard":true,"ignoredTitles":["^Weekly"]}`

func TestSettingsPut_AnOmittedFieldKeepsWhatIsSaved(t *testing.T) {
	t.Parallel()

	for name, body := range map[string]string{
		"nothing sent": `{}`,
		"all null": `{"githubUsername":null,"forgejoUrl":null,"forgejoUsername":null,` +
			`"renovateRebaseLabel":null,"hideDependencyDashboard":null,"ignoredTitles":null}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srv := newTestServer(t)
			cookie, _, _ := registerViaRealCeremony(t, srv)
			status, _ := putSettings(t, srv.URL, everySetting, cookie)
			require.Equal(t, http.StatusOK, status)
			before := getSettings(t, srv.URL, cookie)

			status, _ = putSettings(t, srv.URL, body, cookie)
			require.Equal(t, http.StatusOK, status)

			assert.Equal(t, before, getSettings(t, srv.URL, cookie))
		})
	}
}

func TestSettingsPut_AnEmptyValueClearsOnlyThatField(t *testing.T) {
	t.Parallel()

	noTitles := func(s *api.SettingsResponse) { s.IgnoredTitles, s.IgnoredTitleCounts = []string{}, []*int{} }
	for name, tc := range map[string]struct {
		body  string
		clear func(*api.SettingsResponse)
	}{
		"github username":   {`{"githubUsername":""}`, func(s *api.SettingsResponse) { s.GitHubUsername = "" }},
		"forgejo username":  {`{"forgejoUsername":""}`, func(s *api.SettingsResponse) { s.ForgejoUsername = "" }},
		"rebase label":      {`{"renovateRebaseLabel":""}`, func(s *api.SettingsResponse) { s.RenovateRebaseLabel, s.BotRebaseLabel = "", "" }},
		"hide dashboard":    {`{"hideDependencyDashboard":false}`, func(s *api.SettingsResponse) { s.HideDependencyDashboard = false }},
		"ignored titles":    {`{"ignoredTitles":[]}`, noTitles},
		"only blank titles": {`{"ignoredTitles":["  "]}`, noTitles},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srv := newTestServer(t)
			cookie, _, _ := registerViaRealCeremony(t, srv)
			status, _ := putSettings(t, srv.URL, everySetting, cookie)
			require.Equal(t, http.StatusOK, status)
			want := getSettings(t, srv.URL, cookie)
			tc.clear(&want)

			status, _ = putSettings(t, srv.URL, tc.body, cookie)
			require.Equal(t, http.StatusOK, status)

			assert.Equal(t, want, getSettings(t, srv.URL, cookie))
		})
	}
}

// The rule that a Forgejo token needs a URL is about what is saved afterwards.
func TestSettingsPut_EmptyingTheForgejoURLAlone_IsStillRefused(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, everySetting, cookie)
	require.Equal(t, http.StatusOK, status)

	status, body := putSettings(t, srv.URL, `{"forgejoUrl":""}`, cookie)

	assert.Equal(t, http.StatusBadRequest, status)
	assert.Equal(t, "forgejoUrl", body["field"])
}

func TestSettingsPut_AnOmittedInstallationID_RemovesNothing(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.signIn(t, "settings")

	status, _ := putSettings(t, c.srv.URL, `{"previousGithubAppInstallationId":100}`, c.cookie)

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, []installationRow{row100, row200}, c.savedInstallations(t))
}

// buildCounter is a server that counts how often the sources are built.
func buildCounter(t *testing.T, opts ...func(*api.Deps)) (srvURL string, cookie *http.Cookie, built *atomic.Int32) {
	t.Helper()

	built = &atomic.Int32{}
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source {
		built.Add(1)

		return nil
	}, false, 0, opts...)
	cookie, _, _ = registerViaRealCeremony(t, srv)

	return srv.URL, cookie, built
}

func TestSettingsPut_RebuildsTheSourcesOnlyWhenAConnectionChanges(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		body   string
		builds int32
	}{
		"nothing":             {`{}`, 0},
		"the same again":      {everySetting, 0},
		"rebase label":        {`{"renovateRebaseLabel":"other"}`, 0},
		"renovate authors":    {`{"renovateAuthors":["other"]}`, 0},
		"hide dashboard":      {`{"hideDependencyDashboard":false}`, 0},
		"ignored titles":      {`{"ignoredTitles":["other"]}`, 0},
		"github token":        {`{"githubToken":"ghp_two"}`, 1},
		"github username":     {`{"githubUsername":"hubot"}`, 1},
		"forgejo url":         {`{"forgejoUrl":"https://other.example.com"}`, 1},
		"forgejo token":       {`{"forgejoToken":"fj_two"}`, 1},
		"forgejo username":    {`{"forgejoUsername":"bob"}`, 1},
		"an emptied username": {`{"githubUsername":""}`, 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srvURL, cookie, built := buildCounter(t)
			status, _ := putSettings(t, srvURL, everySetting, cookie)
			require.Equal(t, http.StatusOK, status)
			built.Store(0)

			status, _ = putSettings(t, srvURL, tc.body, cookie)
			require.Equal(t, http.StatusOK, status)

			assert.Equal(t, tc.builds, built.Load())
		})
	}
}

// A rebuild that failed is still owed: saving again must not answer that all is
// well because the saved values already match.
func TestSettingsPut_AfterAFailedRebuild_TheSameSaveTriesAgain(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := buildCounter(t, func(d *api.Deps) { d.DisconnectTimeout = -time.Second })
	status, _ := putSettings(t, srvURL, `{"githubUsername":"octocat"}`, cookie)
	require.Equal(t, http.StatusInternalServerError, status)

	status, _ = putSettings(t, srvURL, `{"githubUsername":"octocat"}`, cookie)

	assert.Equal(t, http.StatusInternalServerError, status)
}

// With no rebuild to restart the stream, an open board is told what to hide.
func TestSettingsPut_TellsAnOpenStreamAboutAChangedChoice(t *testing.T) {
	t.Parallel()

	calls := &atomic.Int64{}
	srvURL, cookie := newTestServerWithSource(t, &titledSource{calls: calls})
	require.Eventually(t, func() bool { return calls.Load() >= 1 }, time.Second, 5*time.Millisecond)

	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	events := make(chan namedEvent, 16)
	go streamNamedEvents(bufio.NewReader(resp.Body), events)
	<-events // the first snapshot

	status, _ := putSettings(t, srvURL, `{"hideDependencyDashboard":true}`, cookie)
	require.Equal(t, http.StatusOK, status)

	// A refresh from before the save can still send a board with the old
	// choice, so read on to the one that carries the new one.
	deadline := time.After(pollBudget)
	for {
		select {
		case ev, ok := <-events:
			require.True(t, ok, "stream closed")
			if ev.name == "board" && strings.Contains(ev.data, `"hideDependencyDashboard":true`) {
				return
			}
		case <-deadline:
			t.Fatal("no board event with the saved choice")
		}
	}
}

func TestSettingsPut_RemovingAnInstallation_RebuildsTheSources(t *testing.T) {
	t.Parallel()

	c := newGHConnFixture(t, true)
	c.signIn(t, "settings")
	c.built.Store(nil) // so only the save's build is looked at

	status, _ := putSettings(t, c.srv.URL, `{"previousGithubAppInstallationId":100,"githubAppInstallationId":0}`, c.cookie)
	require.Equal(t, http.StatusOK, status)

	built := c.built.Load()
	require.NotNil(t, built)
	assert.Equal(t, []int64{200}, built.GitHubAppInstallationIDs)
}
