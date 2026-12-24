package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

// A user whose only GitHub credential is a linked account has no App and no
// saved token, yet the requests made as that account are theirs (#8109).
func TestForgeAPIStats_ListsTheLinkedGitHubAccountsRequests(t *testing.T) {
	t.Parallel()

	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"id":1001,"login":"octocat"}`))
	}))
	t.Cleanup(gh.Close)

	counters := apistats.New()
	counters.Add(apistats.Key{Forge: "github", Credential: apistats.LinkedAccountCredential("octocat"), Kind: apistats.KindFull, Repo: "alrayyes/a"}, apistats.Count{REST: 5})
	counters.Add(apistats.Key{Forge: "github", Credential: apistats.LinkedAccountCredential("mallory"), Kind: apistats.KindFull}, apistats.Count{REST: 9})
	counters.Add(apistats.Key{Forge: "github", Credential: apistats.TokenCredential("somebody-elses-token"), Kind: apistats.KindFull}, apistats.Count{REST: 7})

	var store *settingspkg.Store
	srv, _, _, _, _ := newTestServerWithDatabase(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0, func(d *api.Deps) {
		store = d.SettingsStore
		d.APIStats = counters
		d.GitHubOAuth = oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", ghConnRedirect, store,
			oauth.GitHubURLs{Web: gh.URL, API: gh.URL})
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", gh.URL, 1001, "",
		&oauth2.Token{AccessToken: "a", RefreshToken: "r", Expiry: time.Now().Add(time.Hour)}))

	// The login is read from GitHub once, in the background, then remembered.
	require.Eventually(t, func() bool {
		_, got := record(t, http.MethodGet, srv.URL+"/api/v1/stats/forge-api", cookie)
		var body forgeAPIStatsBody
		require.NoError(t, json.Unmarshal(got.body, &body))

		return len(body.Buckets) == 1
	}, pollBudget, 10*time.Millisecond)

	_, got := record(t, http.MethodGet, srv.URL+"/api/v1/stats/forge-api", cookie)
	var body forgeAPIStatsBody
	require.NoError(t, json.Unmarshal(got.body, &body))
	require.Len(t, body.Buckets, 1, "only the linked account's own bucket shows")
	assert.Equal(t, apistats.LinkedAccountCredential("octocat"), body.Buckets[0].Credential)
	assert.EqualValues(t, 5, body.Buckets[0].REST)
}
