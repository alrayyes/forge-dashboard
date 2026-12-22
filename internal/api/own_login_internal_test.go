package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func TestOwnLogin_IsTheSavedForgejoAccountAndEmptyWhereNothingIsLinked(t *testing.T) {
	t.Parallel()
	deps, _ := rebuildFixture(t)
	require.NoError(t, deps.SettingsStore.Set(t.Context(), settings.Credentials{ForgejoURL: "https://saved.test", ForgejoAccount: "octo-owner"}))

	assert.Equal(t, "octo-owner", OwnLogin(t.Context(), deps, dashboard.ForgeForgejo))
	assert.Empty(t, OwnLogin(t.Context(), deps, dashboard.ForgeGitHub), "no GitHub account is linked")
}

// A linked GitHub account is the owner there. GitHub's answer comes after the
// first ask, since the read never waits for it.
func TestOwnLogin_IsTheLinkedGitHubLoginOnceGitHubHasAnswered(t *testing.T) {
	t.Parallel()
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/user" || r.Header.Get("Authorization") != "Bearer ghu-1" {
			http.Error(w, "no", http.StatusUnauthorized)

			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"login": "octo-owner", "id": 42})
	}))
	t.Cleanup(gh.Close)
	deps, _ := rebuildFixture(t)
	require.NoError(t, deps.SettingsStore.SaveOAuthToken(t.Context(), "github", gh.URL, &oauth2.Token{
		AccessToken: "ghu-1", RefreshToken: "ghr-1", Expiry: time.Now().Add(time.Hour),
	}))
	deps.GitHubOAuth = oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", "https://board.example/cb", deps.SettingsStore,
		oauth.GitHubURLs{Web: gh.URL, API: gh.URL})

	require.Eventually(t, func() bool {
		return OwnLogin(t.Context(), deps, dashboard.ForgeGitHub) == "octo-owner"
	}, 5*time.Second, 10*time.Millisecond)
	assert.Empty(t, OwnLogin(t.Context(), deps, dashboard.ForgeForgejo), "no Forgejo account is saved")
}
