package api_test

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

const linkedAvatarURL = "https://avatars.githubusercontent.com/u/1001?v=4"

// bothSettings reads the settings both ways the server answers them.
func bothSettings(t *testing.T, srvURL string, cookie *http.Cookie) []map[string]any {
	t.Helper()

	_, _, summary := getSettingsSummary(t, srvURL, cookie)

	return []map[string]any{settingsPage(t, srvURL, cookie), summary}
}

// settingsPage is GET /api/v1/settings as it is on the wire.
func settingsPage(t *testing.T, srvURL string, cookie *http.Cookie) map[string]any {
	t.Helper()

	resp := doJSON(t, http.MethodGet, srvURL+"/api/v1/settings", "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var body map[string]any
	require.NoError(t, readJSON(resp, &body))

	return body
}

// avatarServer is a server whose GitHub is gh.
func avatarServer(t *testing.T, gh *httptest.Server) (string, *http.Cookie, *settingspkg.Store) {
	t.Helper()

	var store *settingspkg.Store
	srv, _, _, _, _ := newTestServerWithDatabase(t, noSources, false, 0, func(d *api.Deps) {
		store = d.SettingsStore
		d.GitHubOAuth = oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", ghConnRedirect, store,
			oauth.GitHubURLs{Web: gh.URL, API: gh.URL})
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)

	return srv.URL, cookie, store
}

func liveToken() *oauth2.Token {
	return &oauth2.Token{AccessToken: "a", RefreshToken: "r", Expiry: time.Now().Add(time.Hour)}
}

func TestSettings_AnswersEachLinkedAccountsAvatar(t *testing.T) {
	t.Parallel()

	gh := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(gh.Close)
	url, cookie, store := avatarServer(t, gh)

	for _, body := range bothSettings(t, url, cookie) {
		assert.NotContains(t, body, "githubAvatarUrl")
		assert.NotContains(t, body, "forgejoAvatarUrl")
	}

	require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", gh.URL, 1001, linkedAvatarURL, liveToken()))
	require.NoError(t, store.SaveForgejoLink(t.Context(), settingspkg.ForgejoLink{
		Instance: "https://forge.example", Account: "alice", AccountID: 2002,
		AvatarURL: "https://forge.example/avatars/abc", Token: liveToken(),
	}))

	for _, body := range bothSettings(t, url, cookie) {
		assert.Equal(t, linkedAvatarURL, body["githubAvatarUrl"])
		assert.Equal(t, "https://forge.example/avatars/abc", body["forgejoAvatarUrl"])
	}

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	for _, body := range bothSettings(t, url, cookie) {
		assert.NotContains(t, body, "githubAvatarUrl")
		assert.Equal(t, "https://forge.example/avatars/abc", body["forgejoAvatarUrl"])
	}
}

func TestSettings_FillsTheAvatarOfAnOlderLink(t *testing.T) {
	t.Parallel()

	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"id":1001,"login":"octocat","avatar_url":"` + linkedAvatarURL + `"}`))
	}))
	t.Cleanup(gh.Close)
	url, cookie, store := avatarServer(t, gh)
	require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", gh.URL, 1001, "", liveToken()))

	require.Eventually(t, func() bool {
		return settingsPage(t, url, cookie)["githubAvatarUrl"] == linkedAvatarURL
	}, pollBudget, 10*time.Millisecond)
}

func TestSettings_AnswersWhileTheForgeIsUnreachable(t *testing.T) {
	t.Parallel()

	var asked atomic.Int32
	release := make(chan struct{})
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		asked.Add(1)
		<-release
		w.WriteHeader(http.StatusBadGateway)
	}))
	t.Cleanup(gh.Close)
	t.Cleanup(func() { close(release) })
	url, cookie, store := avatarServer(t, gh)
	require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", gh.URL, 1001, "", liveToken()))

	// The forge holds every request, so an answer proves none waits for it.
	for _, body := range bothSettings(t, url, cookie) {
		assert.Equal(t, true, body["githubOAuthConnected"])
		assert.NotContains(t, body, "githubAvatarUrl")
	}
}
