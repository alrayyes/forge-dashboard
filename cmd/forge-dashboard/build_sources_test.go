package main

// This file is package main, not main_test, on purpose: it tests unexported
// functions of the program itself, and another package can't import package
// main. Anything that can live in a library package is tested there instead
// (rules/go-test.md prefers the external test package).

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"database/sql"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/alrayyes/forge-dashboard/internal/githubstatus"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

func newTestAuthStore(t *testing.T) *auth.Store {
	t.Helper()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "auth.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	store := auth.NewStore(db)
	require.NoError(t, store.Init(t.Context()))

	return store
}

// testGitHubAppPrivateKeyPEM is a throwaway RSA key generated once and
// reused across every #620 precedence test in this file.
var testGitHubAppPrivateKeyPEM = generateTestGitHubAppPrivateKeyPEM()

func generateTestGitHubAppPrivateKeyPEM() []byte {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		panic(err)
	}

	return pem.EncodeToMemory(&pem.Block{
		Type:  "RSA PRIVATE KEY",
		Bytes: x509.MarshalPKCS1PrivateKey(key),
	})
}

// githubAppTestServer serves the installation-token-minting endpoint,
// GET /installation/repositories (fetchAppRepos' own repo-discovery
// call — #625) and /graphql, reporting back which Authorization scheme
// actually reached it — "token ..." for an App installation, "Bearer
// ..." for a personal access token — so a test can prove which
// credential buildGitHubSource actually picked without needing to
// inspect the *github.Client's own unexported fields. The installation
// listing returns zero repos: these tests only care which credential
// won, not what it fetched, and fetchAppRepos captures the same auth
// header on that REST call before it would ever reach /graphql for an
// empty repo list.
func githubAppTestServer(t *testing.T) (srv *httptest.Server, lastAuthHeader *string) {
	t.Helper()
	lastAuthHeader = new(string)

	mux := http.NewServeMux()
	mux.HandleFunc("/app/installations/42/access_tokens", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"token":"installation-token-value","expires_at":"` + time.Now().Add(time.Hour).UTC().Format(time.RFC3339) + `"}`))
	})
	mux.HandleFunc("/installation/repositories", func(w http.ResponseWriter, r *http.Request) {
		*lastAuthHeader = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"total_count":0,"repositories":[]}`))
	})
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		*lastAuthHeader = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":{"rateLimit":{"limit":5000,"remaining":5000,"resetAt":"2026-09-14T16:00:00Z"},"viewer":{"repositories":{"pageInfo":{"hasNextPage":false},"nodes":[]}}}}`))
	})
	srv = httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv, lastAuthHeader
}

func TestBuildGitHubSource_AnAppInstallation_ReadsAsTheInstallation(t *testing.T) {
	t.Parallel()

	srv, lastAuthHeader := githubAppTestServer(t)

	source := buildGitHubSource(
		settings.Credentials{GitHubAppInstallationIDs: []int64{42}},
		1, testGitHubAppPrivateKeyPEM, srv.URL, nil, nil, githubShared{},
	)
	require.NotNil(t, source)

	source.Fetch(t.Context())

	assert.Contains(t, *lastAuthHeader, "installation-token-value", "the App installation should have read")
}

func TestBuildGitHubSource_AppConstructionFails_ReadsNothing(t *testing.T) {
	t.Parallel()

	srv, lastAuthHeader := githubAppTestServer(t)

	// A malformed key makes github.NewAppClient fail construction, so nothing
	// reads.
	source := buildGitHubSource(
		settings.Credentials{GitHubAppInstallationIDs: []int64{42, 43}},
		1, []byte("not a pem"), srv.URL, nil, nil, githubShared{},
	)
	require.NotNil(t, source)

	result := source.Fetch(t.Context())

	assert.False(t, result.Health.Reachable)
	assert.Empty(t, *lastAuthHeader)
}

func TestBuildGitHubSource_NoInstallationReadsNothing(t *testing.T) {
	t.Parallel()

	source := buildGitHubSource(
		settings.Credentials{},
		0, nil, "", nil, nil, githubShared{},
	)

	assert.Nil(t, source)
}

// Uninstalling the App leaves the signed-in account behind. Its token reads
// only what an installation reaches, so reading with it once the last
// installation is gone showed rows saved under that account long ago as
// stale (#8407). With an App in use, no installation means no GitHub source.
func TestBuildGitHubSource_AppInUseButNoInstallation_ReadsNothingWithTheLinkedAccount(t *testing.T) {
	t.Parallel()

	source := buildGitHubSource(
		settings.Credentials{},
		1, testGitHubAppPrivateKeyPEM, "", nil, nil, githubShared{linked: signedInGitHub(t)},
	)

	assert.Nil(t, source)
}

func TestBuildGitHubSource_AppFailsWithNoFallback_ReportsHealthError(t *testing.T) {
	t.Parallel()

	// No linked account — nothing to fall back to once
	// the (deliberately broken) App branch fails.
	source := buildGitHubSource(
		settings.Credentials{GitHubAppInstallationIDs: []int64{42}},
		1, []byte("not a pem"), "", nil, nil, githubShared{},
	)
	require.NotNil(t, source)

	result := source.Fetch(t.Context())

	assert.False(t, result.Health.Reachable)
}

func TestBuildGitHubSource_ClientsOnOneCacheShareAnItemsRenderedBody(t *testing.T) {
	t.Parallel()
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		_, _ = w.Write([]byte(`{"body_html":"<a href=\"https://github.com/user-attachments/assets/a\"><img src=\"https://private-user-images.githubusercontent.com/s.png\"></a>"}`))
	}))
	t.Cleanup(srv.Close)
	cache := github.NewRenderedBodyCache()
	linked := signedInGitHub(t)
	item := dashboard.ImageItem{Kind: dashboard.ImageItemIssue, Number: 7}

	// A request builds its own client, as buildSources does.
	for range 2 {
		source := buildGitHubSource(settings.Credentials{}, 0, nil, srv.URL, nil, nil, githubShared{bodies: cache, linked: linked})
		resolver, ok := source.(dashboard.ImageLinkResolver)
		require.True(t, ok)
		_, err := resolver.SignedImageURL(t.Context(), "octo", "repo", item, "https://github.com/user-attachments/assets/a")
		require.NoError(t, err)
	}

	assert.EqualValues(t, 1, calls.Load())
}

// Not parallel: it points the package's GitHub API address at a local server.
func TestBuildSources_SourcesBuiltOnSeparateRequestsShareRenderedBodies(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		_, _ = w.Write([]byte(`{"body_html":"<a href=\"https://github.com/user-attachments/assets/a\"><img src=\"https://private-user-images.githubusercontent.com/a.png\"></a><a href=\"https://github.com/user-attachments/assets/b\"><img src=\"https://private-user-images.githubusercontent.com/b.png\"></a>"}`))
	}))
	t.Cleanup(srv.Close)
	githubAPIBaseURL = srv.URL
	t.Cleanup(func() { githubAPIBaseURL = "" })
	build := buildSources(newTestAuthStore(t), nil, 0, nil, nil, nil, signedInGitHub(t))
	item := dashboard.ImageItem{Kind: dashboard.ImageItemIssue, Number: 7}

	for _, link := range []string{"https://github.com/user-attachments/assets/a", "https://github.com/user-attachments/assets/b"} {
		sources := build(settings.Credentials{})
		require.Len(t, sources, 1)
		resolver, ok := sources[0].(dashboard.ImageLinkResolver)
		require.True(t, ok)
		got, err := resolver.SignedImageURL(t.Context(), "octo", "repo", item, link)
		require.NoError(t, err)
		assert.NotEmpty(t, got)
	}

	assert.EqualValues(t, 1, calls.Load())
}

// Not parallel: it points the package's GitHub API address at a local server.
func TestBuildSources_SourcesBuiltOnSeparateRequestsShareAdvisoryLists(t *testing.T) {
	var alertReads atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/octo/repo/dependabot/alerts", func(w http.ResponseWriter, _ *http.Request) {
		alertReads.Add(1)
		_, _ = w.Write([]byte(`[{"number":1,"state":"open","created_at":"2026-10-21T14:12:00Z","html_url":"https://github.com/octo/repo/security/dependabot/1","dependency":{"package":{"name":"left-pad"}},"security_advisory":{"severity":"high","summary":"s"}}]`))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	githubAPIBaseURL = srv.URL
	t.Cleanup(func() { githubAPIBaseURL = "" })
	build := buildSources(newTestAuthStore(t), nil, 0, nil, nil, nil, signedInGitHub(t))

	for range 2 {
		sources := build(settings.Credentials{})
		require.Len(t, sources, 1)
		lister, ok := sources[0].(dashboard.AdvisoryLister)
		require.True(t, ok)
		got, err := lister.ListAdvisories(t.Context(), "octo", "repo")
		require.NoError(t, err)
		require.Len(t, got.Advisories, 1)
	}

	assert.EqualValues(t, 1, alertReads.Load(), "the second open reuses the first client's list")
}

// Not parallel: it sets OSV_ADVISORIES.
func TestBuildSources_ForgejoSourceListsAdvisoriesThroughItsClient(t *testing.T) {
	t.Setenv("OSV_ADVISORIES", "on")
	var repoReads atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/version", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"version":"15.0.0"}`))
	})
	mux.HandleFunc("/api/v1/repos/octo/repo", func(w http.ResponseWriter, _ *http.Request) {
		repoReads.Add(1)
		// No default branch, so there are no lock files and OSV is never asked.
		_, _ = w.Write([]byte(`{"default_branch":""}`))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	sources := buildSources(newTestAuthStore(t), nil, 0, nil, nil, signedInForgejo(t, srv.URL), nil)(settings.Credentials{ForgejoURL: srv.URL})
	require.Len(t, sources, 1)

	lister, ok := sources[0].(dashboard.AdvisoryLister)
	require.True(t, ok)
	_, err := lister.ListAdvisories(t.Context(), "octo", "repo")

	require.NoError(t, err)
	assert.EqualValues(t, 1, repoReads.Load())
}

// Not parallel: it points the package's status page address at a local server.
func TestBuildSources_GitHubSourceAsksTheStatusPageButForgejoDoesNot(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		_, _ = w.Write([]byte(`{"status":{"indicator":"minor"},"components":[{"name":"Actions","status":"degraded_performance"}],"incidents":[{"name":"Slow runs","components":[{"name":"Actions"}]}]}`))
	}))
	t.Cleanup(srv.Close)
	githubStatusURL = srv.URL
	t.Cleanup(func() { githubStatusURL = githubstatus.BaseURL })
	build := buildSources(newTestAuthStore(t), nil, 0, nil, nil, signedInForgejo(t, "https://forge.example"), signedInGitHub(t))

	sources := build(settings.Credentials{ForgejoURL: "https://forge.example"})
	require.Len(t, sources, 2)
	for range 2 {
		src, ok := sources[0].(dashboard.ProviderStatusSource)
		require.True(t, ok)
		got := src.ProviderStatus(t.Context())
		require.NotNil(t, got)
		assert.Equal(t, []string{"Slow runs"}, got.Incidents)
	}
	_, forgejoAsks := sources[1].(dashboard.ProviderStatusSource)

	assert.False(t, forgejoAsks, "Forgejo has no status feed")
	assert.EqualValues(t, 1, calls.Load(), "one cache across the clients")
}

// twoInstallationServer mints a different token for installations 42 and 43
// and records which ones reached the repository listing.
func twoInstallationServer(t *testing.T) (*sync.Map, string) {
	t.Helper()
	seen := &sync.Map{}
	mux := http.NewServeMux()
	for _, id := range []string{"42", "43"} {
		mux.HandleFunc("/app/installations/"+id+"/access_tokens", func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"token":"token-` + id + `","expires_at":"` + time.Now().Add(time.Hour).UTC().Format(time.RFC3339) + `"}`))
		})
	}
	mux.HandleFunc("/installation/repositories", func(w http.ResponseWriter, r *http.Request) {
		seen.Store(r.Header.Get("Authorization"), true)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"total_count":0,"repositories":[]}`))
	})
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":{"rateLimit":{"limit":5000,"remaining":5000,"resetAt":"2026-09-14T16:00:00Z"},"viewer":{"repositories":{"pageInfo":{"hasNextPage":false},"nodes":[]}}}}`))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return seen, srv.URL
}

func TestBuildGitHubSource_SeveralInstallations_EachReadsWithItsOwnToken(t *testing.T) {
	t.Parallel()

	seen, url := twoInstallationServer(t)
	source := buildGitHubSource(
		settings.Credentials{GitHubAppInstallationIDs: []int64{42, 43}},
		1, testGitHubAppPrivateKeyPEM, url, nil, nil, githubShared{},
	)
	require.NotNil(t, source)
	multi, ok := source.(*github.Multi)
	require.True(t, ok, "two installations make a composite source")
	assert.Len(t, multi.Members(), 2)

	source.Fetch(t.Context())

	_, first := seen.Load("token token-42")
	_, second := seen.Load("token token-43")
	assert.True(t, first, "installation 42 read with its own token")
	assert.True(t, second, "installation 43 read with its own token")
}

func TestBuildGitHubSource_OneInstallation_IsAPlainClient(t *testing.T) {
	t.Parallel()

	_, url := twoInstallationServer(t)
	source := buildGitHubSource(
		settings.Credentials{GitHubAppInstallationIDs: []int64{42}},
		1, testGitHubAppPrivateKeyPEM, url, nil, nil, githubShared{},
	)

	_, isClient := source.(*github.Client)
	assert.True(t, isClient)
}

// The source a request builds has never fetched, and still knows what the
// polling one's installation listed.
func TestBuildGitHubSource_OneInstallation_SharesWhatItListed(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/app/installations/42/access_tokens", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"token":"token-42","expires_at":"2099-01-01T00:00:00Z"}`))
	})
	mux.HandleFunc("/installation/repositories", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"total_count":1,"repositories":[{"name":"b","full_name":"acme/b","owner":{"login":"acme"}}]}`))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	shared := githubShared{routes: github.NewRouteMemory()}
	build := func() dashboard.Source {
		return buildGitHubSource(settings.Credentials{GitHubAppInstallationIDs: []int64{42}}, 1, testGitHubAppPrivateKeyPEM, srv.URL, nil, nil, shared)
	}

	build().Fetch(t.Context())

	client, ok := build().(*github.Client)
	require.True(t, ok)
	_, _, learned := client.RouteOf("acme", "b")
	assert.True(t, learned)
}

// Not parallel: it points the package's GitHub API address at a local server.
func TestBuildSources_AChecksListSkipsTheStatusReadAnEarlierPollRuledOut(t *testing.T) {
	var statusReads atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"data":{"repository":{"url":"u","defaultBranchRef":{"target":{"oid":"cafef00d","statusCheckRollup":{"state":"SUCCESS","contexts":{"checkRunCountsByState":[{"state":"SUCCESS","count":1}],"statusContextCountsByState":[],"nodes":[]}}}}}}}`))
	})
	mux.HandleFunc("/repos/octo/repo/commits", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`[{"sha":"cafef00d"}]`))
	})
	mux.HandleFunc("/repos/octo/repo/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"check_runs":[{"name":"build","status":"completed","conclusion":"success"}]}`))
	})
	mux.HandleFunc("/repos/octo/repo/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		statusReads.Add(1)
		_, _ = w.Write([]byte(`{"statuses":[]}`))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	githubAPIBaseURL = srv.URL
	t.Cleanup(func() { githubAPIBaseURL = "" })
	build := buildSources(newTestAuthStore(t), nil, 0, nil, nil, nil, signedInGitHub(t))
	creds := settings.Credentials{}

	poll, ok := build(creds)[0].(dashboard.MainBranchRefresher)
	require.True(t, ok)
	_, err := poll.FetchMainBranch(t.Context(), "octo", "repo", "octo/repo")
	require.NoError(t, err)
	dialog, ok := build(creds)[0].(dashboard.DefaultBranchChecker)
	require.True(t, ok)
	checks, err := dialog.ListDefaultBranchChecks(t.Context(), "octo", "repo")
	require.NoError(t, err)

	assert.Len(t, checks, 1)
	assert.Zero(t, statusReads.Load())
}
