package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

const ghLinkedRedirect = "https://dash.example.com/api/v1/connections/github/callback"

// linkedGitHub is a fake GitHub: the token endpoint (a refresh works once),
// GET /user, an installation's two repos and what the linked user can read of
// them, and an empty answer for every GraphQL read. It records each GraphQL
// request's Authorization header and what the pair store held at that moment.
type linkedGitHub struct {
	srv   *httptest.Server
	store *pairStore

	mu        sync.Mutex
	graphqlAs []string
	savedThen []string
	login     string
	listCalls int
	listFails bool
	commentAs []string
}

func (f *linkedGitHub) setLogin(login string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.login = login
}

func (f *linkedGitHub) failList(fails bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.listFails = fails
}

func (f *linkedGitHub) listCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.listCalls
}

func newLinkedGitHub(t *testing.T) *linkedGitHub {
	t.Helper()

	f := &linkedGitHub{login: "octocat"}
	mux := http.NewServeMux()
	mux.HandleFunc("/login/oauth/access_token", func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		if r.PostForm.Get("grant_type") == "authorization_code" {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "ghu-3", "refresh_token": "ghr-3", "token_type": "bearer", "expires_in": 28800})

			return
		}
		if r.PostForm.Get("refresh_token") != "ghr-1" {
			http.Error(w, `{"error":"bad_refresh_token"}`, http.StatusBadRequest)

			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "ghu-2", "refresh_token": "ghr-2", "token_type": "bearer", "expires_in": 28800})
	})
	mux.HandleFunc("/applications/id/grant", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("/user", func(w http.ResponseWriter, _ *http.Request) {
		f.mu.Lock()
		login := f.login
		f.mu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{"login": login, "id": 1001})
	})
	mux.HandleFunc("/app/installations/42/access_tokens", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"token": "installation-token", "expires_at": time.Now().Add(time.Hour).UTC().Format(time.RFC3339)})
	})
	mux.HandleFunc("/installation/repositories", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"total_count": 2, "repositories": []map[string]any{
			{"name": "one", "full_name": "octocat/one", "html_url": "https://github.com/octocat/one", "owner": map[string]any{"login": "octocat"}},
			{"name": "two", "full_name": "octocat/two", "html_url": "https://github.com/octocat/two", "owner": map[string]any{"login": "octocat"}},
		}})
	})
	mux.HandleFunc("/user/installations/42/repositories", func(w http.ResponseWriter, _ *http.Request) {
		f.mu.Lock()
		f.listCalls++
		fails, login := f.listFails, f.login
		f.mu.Unlock()
		if fails {
			http.Error(w, "boom", http.StatusInternalServerError)

			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"total_count": 1, "repositories": []map[string]any{{"full_name": login + "/one"}}})
	})
	mux.HandleFunc("/repos/octocat/one/issues/7/comments", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.commentAs = append(f.commentAs, r.Header.Get("Authorization"))
		f.mu.Unlock()
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]any{"id": 1})
	})
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.graphqlAs = append(f.graphqlAs, r.Header.Get("Authorization"))
		if f.store.token != nil {
			f.savedThen = append(f.savedThen, f.store.token.RefreshToken)
		}
		f.mu.Unlock()

		empty := map[string]any{
			"pullRequests": map[string]any{"nodes": []map[string]any{}},
			"issuesTotal":  map[string]any{"totalCount": 0},
			"issues":       map[string]any{"nodes": []map[string]any{}},
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"data": map[string]any{
			"rateLimit": map[string]any{"limit": 5000, "cost": 1, "remaining": 4999, "resetAt": "2026-09-14T16:00:00Z"},
			"r0":        empty,
			"r1":        empty,
			"viewer": map[string]any{"repositories": map[string]any{
				"pageInfo": map[string]any{"hasNextPage": false}, "nodes": []map[string]any{},
			}},
		}})
	})
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)

	return f
}

// link returns the connection for a pair that was granted by this fake, held
// in a store the fake can inspect. Not parallel: it points the package's
// GitHub API address at the fake.
func (f *linkedGitHub) link(t *testing.T, expiry time.Time) *oauth.GitHub {
	t.Helper()

	f.store = &pairStore{instance: f.srv.URL, token: &oauth2.Token{AccessToken: "ghu-1", RefreshToken: "ghr-1", Expiry: expiry}}
	githubAPIBaseURL = f.srv.URL
	t.Cleanup(func() { githubAPIBaseURL = "" })

	return oauth.NewGitHubAt(t.Context(), "id", "secret", ghLinkedRedirect, f.store, oauth.GitHubURLs{Web: f.srv.URL, API: f.srv.URL})
}

func TestBuildSources_ALinkedGitHubAccountWithNoInstallationReadsWithTheRefreshedPairAlreadySaved(t *testing.T) {
	f := newLinkedGitHub(t)
	conn := f.link(t, time.Now().Add(-time.Minute))

	sources := buildSources(newTestAuthStore(t), nil, 0, nil, nil, nil, conn)(settings.Credentials{})
	require.Len(t, sources, 1)
	result := sources[0].Fetch(t.Context())

	require.True(t, result.Health.Reachable, result.Health.Error)
	f.mu.Lock()
	defer f.mu.Unlock()
	require.NotEmpty(t, f.graphqlAs)
	for i, auth := range f.graphqlAs {
		assert.Equal(t, "Bearer ghu-2", auth)
		assert.Equal(t, "ghr-2", f.savedThen[i], "the rotated pair was saved before the request that used it")
	}
}

func TestBuildSources_ALinkedGitHubAccountWinsOverASavedPersonalToken(t *testing.T) {
	f := newLinkedGitHub(t)
	conn := f.link(t, time.Now().Add(time.Hour))

	sources := buildSources(newTestAuthStore(t), nil, 0, nil, nil, nil, conn)(settings.Credentials{GitHubToken: "pasted"})
	require.Len(t, sources, 1)
	sources[0].Fetch(t.Context())

	f.mu.Lock()
	defer f.mu.Unlock()
	require.NotEmpty(t, f.graphqlAs)
	assert.Equal(t, "Bearer ghu-1", f.graphqlAs[0])
}

func TestBuildSources_AnInstallationReadsOnlyTheReposTheLinkedAccountCanRead(t *testing.T) {
	f := newLinkedGitHub(t)
	conn := f.link(t, time.Now().Add(time.Hour))

	sources := buildSources(newTestAuthStore(t), nil, 1, testGitHubAppPrivateKeyPEM, nil, nil, conn)(settings.Credentials{GitHubAppInstallationID: 42, GitHubAppInstallationIDs: []int64{42}})
	require.Len(t, sources, 1)
	result := sources[0].Fetch(t.Context())

	require.True(t, result.Health.Reachable, result.Health.Error)
	assert.Equal(t, 1, result.Health.RepoCount, fmt.Sprint(result.Health))
}

func TestBuildSources_AnInstallationWithNoLinkedAccountReadsEveryRepoItSees(t *testing.T) {
	f := newLinkedGitHub(t)
	conn := f.link(t, time.Now().Add(time.Hour))
	require.NoError(t, conn.Disconnect(t.Context()))

	sources := buildSources(newTestAuthStore(t), nil, 1, testGitHubAppPrivateKeyPEM, nil, nil, conn)(settings.Credentials{GitHubAppInstallationID: 42, GitHubAppInstallationIDs: []int64{42}})
	require.Len(t, sources, 1)
	result := sources[0].Fetch(t.Context())

	require.True(t, result.Health.Reachable, result.Health.Error)
	assert.Equal(t, 2, result.Health.RepoCount)
}

// appSource builds the one installation's source beside the linked account.
func appSource(t *testing.T, conn *oauth.GitHub, token string) dashboard.Source {
	t.Helper()

	sources := buildSources(newTestAuthStore(t), nil, 1, testGitHubAppPrivateKeyPEM, nil, nil, conn)(settings.Credentials{GitHubToken: token, GitHubAppInstallationID: 42, GitHubAppInstallationIDs: []int64{42}})
	require.Len(t, sources, 1)

	return sources[0]
}

// postCommand posts body on octocat/one#7 and answers the credential it went
// out with.
func (f *linkedGitHub) postCommand(t *testing.T, src dashboard.Source, body string) string {
	t.Helper()

	commenter, ok := src.(dashboard.PullRequestCommenter)
	require.True(t, ok)
	require.NoError(t, commenter.CommentPullRequest(t.Context(), "octocat", "one", 7, body))

	f.mu.Lock()
	defer f.mu.Unlock()
	require.NotEmpty(t, f.commentAs)

	return f.commentAs[len(f.commentAs)-1]
}

func TestBuildSources_AnInstallationWithNoSavedTokenIdentifiesAs(t *testing.T) {
	tests := []struct{ body, want string }{
		{"@dependabot rebase", "Bearer ghu-1"},
		{"@dependabot recreate", "Bearer ghu-1"},
		{"thanks", "token installation-token"},
	}
	for _, tt := range tests {
		t.Run(tt.body, func(t *testing.T) {
			f := newLinkedGitHub(t)
			src := appSource(t, f.link(t, time.Now().Add(time.Hour)), "")

			assert.Equal(t, tt.want, f.postCommand(t, src, tt.body))
		})
	}
}

func TestBuildSources_ALinkedAccountUnlocksAnInstallationsDependabotCommands(t *testing.T) {
	f := newLinkedGitHub(t)
	src := appSource(t, f.link(t, time.Now().Add(time.Hour)), "")

	assert.Empty(t, dashboard.DependabotCommandsBlockedReason(src))
}

func TestBuildSources_AnInstallationPrefersTheSavedTokenOverTheLinkedAccountForComments(t *testing.T) {
	f := newLinkedGitHub(t)
	src := appSource(t, f.link(t, time.Now().Add(time.Hour)), "pasted")

	assert.Equal(t, "Bearer pasted", f.postCommand(t, src, "@dependabot rebase"))
}

func TestBuildSources_ADependabotCommandUsesTheRenewedLinkedToken(t *testing.T) {
	f := newLinkedGitHub(t)
	src := appSource(t, f.link(t, time.Now().Add(-time.Minute)), "")

	assert.Equal(t, "Bearer ghu-2", f.postCommand(t, src, "@dependabot rebase"))
}

// behindDependabotSource is a real installation source whose read answers one
// Dependabot pull request that is behind its base.
type behindDependabotSource struct {
	dashboard.Source
	dashboard.PullRequestCommenter
	dashboard.DependabotCommandBlocker
}

func (behindDependabotSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "octocat/one", Number: 7, Behind: true, Author: "dependabot"}},
	}
}

// autoUpdateOne has auto-update on for octocat/one and nothing else.
type autoUpdateOne struct{}

func (autoUpdateOne) AutoUpdateBranchRepos(context.Context) (map[string]struct{}, error) {
	return map[string]struct{}{"github/octocat/one": {}}, nil
}

func (autoUpdateOne) PullRequestAutoUpdates(context.Context) (map[string]bool, error) {
	return map[string]bool{}, nil
}

func (autoUpdateOne) ForgetPullRequestAutoUpdates(context.Context, []string) error { return nil }

func (autoUpdateOne) RenovateRebaseLabel(context.Context) (string, error) { return "rebase", nil }

func (autoUpdateOne) RenovateAuthors(context.Context) ([]string, error) { return nil, nil }

func TestBuildSources_AutoUpdateRebasesADependabotPullRequestAsTheLinkedAccount(t *testing.T) {
	f := newLinkedGitHub(t)
	src := appSource(t, f.link(t, time.Now().Add(time.Hour)), "")
	commenter, ok := src.(dashboard.PullRequestCommenter)
	require.True(t, ok)
	blocker, ok := src.(dashboard.DependabotCommandBlocker)
	require.True(t, ok)

	agg := dashboard.NewAggregator([]dashboard.Source{behindDependabotSource{src, commenter, blocker}})
	agg.EnableAutoUpdateBranch(autoUpdateOne{})
	agg.Refresh(t.Context())

	f.mu.Lock()
	defer f.mu.Unlock()
	assert.Equal(t, []string{"Bearer ghu-1"}, f.commentAs)
}

func TestBuildSources_DependabotCommandsLockWhenTheLinkIsGone(t *testing.T) {
	tests := map[string]func(t *testing.T, f *linkedGitHub) dashboard.Source{
		"disconnected under a running source": func(t *testing.T, f *linkedGitHub) dashboard.Source {
			t.Helper()
			conn := f.link(t, time.Now().Add(time.Hour))
			src := appSource(t, conn, "")
			require.NoError(t, conn.Disconnect(t.Context()))

			return src
		},
		"the link can no longer be renewed": func(t *testing.T, f *linkedGitHub) dashboard.Source {
			t.Helper()
			conn := f.link(t, time.Now().Add(-time.Minute))
			f.store.token.RefreshToken = "spent"

			return appSource(t, conn, "")
		},
	}
	for name, build := range tests {
		t.Run(name, func(t *testing.T) {
			src := build(t, newLinkedGitHub(t))

			reason := dashboard.DependabotCommandsBlockedReason(src)

			assert.Contains(t, reason, "Connect your GitHub account or save a personal access token")
		})
	}
}

func TestVisibleRepos_ARelinkAsAnotherUserIsNotFilteredByTheOldUsersList(t *testing.T) {
	f := newLinkedGitHub(t)
	conn := f.link(t, time.Now().Add(time.Hour))
	read := newVisibleRepos(conn).forInstallation(42)

	first, err := read(t.Context())
	require.NoError(t, err)
	require.Contains(t, first, "octocat/one")

	require.NoError(t, conn.Disconnect(t.Context()))
	f.setLogin("bob")
	state, err := url.Parse(conn.Begin(oauth.ReturnSetup))
	require.NoError(t, err)
	_, err = conn.Finish(t.Context(), state.Query().Get("state"), "code")
	require.NoError(t, err)

	second, err := read(t.Context())
	require.NoError(t, err)
	assert.Contains(t, second, "bob/one")
}

func TestVisibleRepos_AFailureIsRememberedBrieflySoABrokenEndpointIsNotHitOnEveryPoll(t *testing.T) {
	f := newLinkedGitHub(t)
	conn := f.link(t, time.Now().Add(time.Hour))
	f.failList(true)
	read := newVisibleRepos(conn).forInstallation(42)

	_, firstErr := read(t.Context())
	_, secondErr := read(t.Context())

	require.Error(t, firstErr)
	require.Error(t, secondErr)
	assert.Equal(t, 1, f.listCount())
}
