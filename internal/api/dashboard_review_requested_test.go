package api_test

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

// Each pull request lists who was asked to review it and says whether that
// includes the signed-in user (#695), by the username saved in Settings for
// that forge when no account is linked.
func TestDashboard_PullRequestsSayWhetherTheirReviewIsRequestedFromMe(t *testing.T) {
	t.Parallel()

	const secretToken = "sekrit-token" // #nosec G101 -- a fake test fixture, not a real credential
	source := &fakeConfiguredSource{
		health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		prs: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, RequestedReviewerLogins: []string{"ryan"}},
			{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 2, RequestedReviewerLogins: []string{"bob"}},
		},
	}
	buildSources := func(c settingspkg.Credentials) []dashboard.Source {
		if c.GitHubToken != secretToken {
			return nil
		}

		return []dashboard.Source{source}
	}
	srv := newTestServerWithSources(t, buildSources)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubToken":"`+secretToken+`","githubUsername":"ryan"}`, cookie)
	_ = putResp.Body.Close()
	require.Equal(t, http.StatusOK, putResp.StatusCode)
	require.Eventually(t, func() bool {
		prs, _ := fetchDashboardWith(t, srv.URL, cookie, "")["pullRequests"].([]any)

		return len(prs) == 2
	}, pollBudget, 10*time.Millisecond, "the background refresh should have picked up the fixture PRs")

	snap := fetchDashboardWith(t, srv.URL, cookie, "")

	byNumber := map[float64]map[string]any{}
	for _, p := range snap["pullRequests"].([]any) {
		pr := p.(map[string]any)
		byNumber[pr["number"].(float64)] = pr
	}
	assert.Equal(t, true, byNumber[1]["reviewRequestedFromMe"])
	assert.Equal(t, false, byNumber[2]["reviewRequestedFromMe"])
	assert.Equal(t, []any{"bob"}, byNumber[2]["requestedReviewerLogins"])
}

// A linked account says who the user is, so it beats the typed username and
// needs none (#7088).
func TestDashboard_ALinkedGitHubAccountSaysWhoseReviewIsRequested(t *testing.T) {
	t.Parallel()

	for name, saved := range map[string]string{"with no username": "", "over another username": "bob"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := &fakeConfiguredSource{
				health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
				prs: []dashboard.PullRequest{
					{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, RequestedReviewerLogins: []string{"octocat"}},
					{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 2, RequestedReviewerLogins: []string{"bob"}},
				},
			}
			c := newGHConnFixtureWithSources(t, true, []dashboard.Source{source})
			c.connect(t)
			putResp := doJSON(t, http.MethodPut, c.srv.URL+"/api/v1/settings", `{"githubUsername":"`+saved+`"}`, c.cookie)
			_ = putResp.Body.Close()
			require.Equal(t, http.StatusOK, putResp.StatusCode)
			require.Eventually(t, func() bool {
				prs, _ := fetchDashboardWith(t, c.srv.URL, c.cookie, "")["pullRequests"].([]any)

				return len(prs) == 2
			}, pollBudget, 10*time.Millisecond)

			prs := fetchDashboardWith(t, c.srv.URL, c.cookie, "")["pullRequests"].([]any)

			requested := map[float64]any{}
			for _, p := range prs {
				pr := p.(map[string]any)
				requested[pr["number"].(float64)] = pr["reviewRequestedFromMe"]
			}
			assert.Equal(t, map[float64]any{1: true, 2: false}, requested)
		})
	}
}

// The board is served from what's already in hand: a GitHub that isn't
// answering, or a link that needs signing in again, leaves the typed username
// in charge and never holds the read up.
func TestDashboard_ALinkThatCannotAnswerLeavesTheTypedUsername(t *testing.T) {
	t.Parallel()

	for name, needsSignIn := range map[string]bool{"GitHub is hanging": false, "the sign-in expired": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			release := make(chan struct{})
			var asked atomic.Int32
			gh := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
				asked.Add(1)
				<-release
			}))
			t.Cleanup(gh.Close)
			t.Cleanup(func() { close(release) })
			source := &fakeConfiguredSource{
				health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
				prs: []dashboard.PullRequest{
					{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 2, RequestedReviewerLogins: []string{"bob"}},
				},
			}
			var store *settingspkg.Store
			srv, _, _, _, _, _ := newTestServerWithDatabase(t, func(settingspkg.Credentials) []dashboard.Source {
				return []dashboard.Source{source}
			}, false, 0, func(d *api.Deps) {
				store = d.SettingsStore
				d.GitHubOAuth = oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", ghConnRedirect, store,
					oauth.GitHubURLs{Web: gh.URL, API: gh.URL})
			})
			cookie, _, _ := registerViaRealCeremony(t, srv)
			putResp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"githubUsername":"bob"}`, cookie)
			_ = putResp.Body.Close()
			require.Equal(t, http.StatusOK, putResp.StatusCode)
			// Linked after the save, so only board reads can ask GitHub from here.
			require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", gh.URL, 1001,
				&oauth2.Token{AccessToken: "a", RefreshToken: "r", Expiry: time.Now().Add(time.Hour)}))
			if needsSignIn {
				require.NoError(t, store.MarkOAuthNeedsSignIn(t.Context(), "github"))
			}

			start := time.Now()
			fetchDashboardWith(t, srv.URL, cookie, "")
			assert.Less(t, time.Since(start), 5*time.Second, "a board read does not wait for GitHub")

			require.Eventually(t, func() bool {
				prs, _ := fetchDashboardWith(t, srv.URL, cookie, "")["pullRequests"].([]any)

				return len(prs) == 1 && prs[0].(map[string]any)["reviewRequestedFromMe"] == true
			}, pollBudget, 10*time.Millisecond)

			if needsSignIn {
				assert.Zero(t, asked.Load(), "a dead link is not asked about")
			}
		})
	}
}
