package api_test

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	authpkg "github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

func hexHMAC(body []byte, secret string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)

	return hex.EncodeToString(mac.Sum(nil))
}

// countingSource increments a shared counter on every Fetch — used to
// tell "the dashboard reflects the state Ensure started it with" apart
// from "a webhook delivery made it fetch again", which a static
// fakeConfiguredSource can't distinguish.
type countingSource struct {
	calls *atomic.Int64
}

func (s *countingSource) Fetch(_ context.Context) dashboard.Result {
	n := s.calls.Add(1)

	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: int(n)}}
}

func (s *countingSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

// gatedCountingSource only advances calls when its Fetch finishes on a live
// context, which is what tells "the refresh survived the request that
// triggered it ending" apart from "it didn't." hold makes later fetches wait
// until the test releases them, so the test orders events, not the clock.
type gatedCountingSource struct {
	calls *atomic.Int64
	gate  atomic.Pointer[chan struct{}]
}

func (s *gatedCountingSource) hold() (release func()) {
	gate := make(chan struct{})
	s.gate.Store(&gate)

	return sync.OnceFunc(func() { close(gate) })
}

func (s *gatedCountingSource) Fetch(ctx context.Context) dashboard.Result {
	if gate := s.gate.Load(); gate != nil {
		select {
		case <-*gate:
		case <-ctx.Done():
		}
	}
	// Checked after the wait: select picks at random when both are ready.
	if err := ctx.Err(); err != nil {
		return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: false, Error: err.Error()}}
	}
	n := s.calls.Add(1)

	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: int(n)}}
}

func (s *gatedCountingSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

// repoCountingSource implements dashboard.RepoRefresher as well as
// dashboard.Source, tracking full-account Fetch calls separately from
// per-repo FetchRepo calls — the assertion surface for "a webhook naming
// a repo triggered a scoped refresh, not a full one."
type repoCountingSource struct {
	fetchCalls     *atomic.Int64
	repoFetchCalls sync.Map        // fullName string -> *atomic.Int64
	forge          dashboard.Forge // zero value reads as GitHub
}

func (s *repoCountingSource) Forge() dashboard.Forge { return s.forgeOrGitHub() }

// forgeOrGitHub is the zero-value-friendly forge: GitHub unless a test set one.
func (s *repoCountingSource) forgeOrGitHub() dashboard.Forge {
	if s.forge == "" {
		return dashboard.ForgeGitHub
	}

	return s.forge
}

func (s *repoCountingSource) Fetch(_ context.Context) dashboard.Result {
	n := s.fetchCalls.Add(1)

	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: s.forgeOrGitHub(), Reachable: true, RepoCount: int(n)},
		Repos:  []dashboard.Repo{{Forge: s.forgeOrGitHub(), FullName: "alrayyes/tempus-fugit"}},
	}
}

func (s *repoCountingSource) FetchRepo(_ context.Context, _, _, fullName string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	counter, _ := s.repoFetchCalls.LoadOrStore(fullName, &atomic.Int64{})
	counter.(*atomic.Int64).Add(1)

	return []dashboard.PullRequest{{Forge: s.forgeOrGitHub(), Repo: fullName, Number: 1}}, nil, nil
}

func (s *repoCountingSource) repoFetchCallCount(fullName string) int64 {
	counter, ok := s.repoFetchCalls.Load(fullName)
	if !ok {
		return 0
	}

	return counter.(*atomic.Int64).Load()
}

// newTestServerWithCountingSource registers a user, saves a throwaway
// GitHub token so a countingSource is wired into the Service
// Aggregator (RefreshNow is a no-op against a user nothing ever called
// Ensure for), and returns the server URL, the shared fetch counter a
// successful webhook delivery should advance, and the session cookie.
//
// It returns only once that first refresh is in the snapshot. calls moves as
// the fetch starts, so waiting on it let a test read the empty board.
func newTestServerWithCountingSource(t *testing.T) (srv string, calls *atomic.Int64, sessionCookie *http.Cookie) {
	t.Helper()
	calls = &atomic.Int64{}
	srv, sessionCookie, service := newTestServerWithService(t, &countingSource{calls: calls}, shortDebounce)
	require.Eventually(t, service.FirstRefreshDone, pollBudget, 5*time.Millisecond, "Ensure's first refresh should have completed")

	return srv, calls, sessionCookie
}

// shortDebounce replaces the real 2 s hold on a webhook's refresh, which would
// stretch every test that waits for one, without skipping the debouncer.
func shortDebounce(_ time.Duration, f func()) func() bool {
	return time.AfterFunc(time.Millisecond, f).Stop
}

// newTestServerWithSource is newTestServerWithCountingSource's shared
// core, parametrized on the Source so a slow one (below) can drive the
// same setup.
//
// Deliberately builds its own server rather than using the shared
// newTestServerWithSources helper: that one's Service ticks every
// testRefreshInterval (10ms), which would tick during a test's own
// assertion window and make "a webhook delivery caused a fetch" and "the
// background timer happened to fire" indistinguishable. An interval far
// longer than any single test can run means the only fetches during it
// are Ensure's own initial one and whatever RefreshNow calls happen.
func newTestServerWithSource(t *testing.T, source dashboard.Source) (srv string, sessionCookie *http.Cookie) {
	t.Helper()

	return newTestServerWithDebounceTimer(t, source, shortDebounce)
}

// newTestServerWithDebounceTimer is newTestServerWithSource with the timer that
// holds webhook refreshes back under the test's control.
func newTestServerWithDebounceTimer(t *testing.T, source dashboard.Source, after dashboard.AfterFunc) (srv string, sessionCookie *http.Cookie) {
	t.Helper()
	srv, sessionCookie, _ = newTestServerWithService(t, source, after)

	return srv, sessionCookie
}

// newTestServerWithService is newTestServerWithDebounceTimer that also hands
// back the Service, for a test
// that reads state a webhook delivery left in the Aggregator.
func newTestServerWithService(t *testing.T, source dashboard.Source, after dashboard.AfterFunc) (srv string, sessionCookie *http.Cookie, service *dashboard.Service) {
	t.Helper()

	return newTestServerWithDrain(t, source, after, &api.Drain{})
}

// newTestServerWithDrain is newTestServerWithService with the Drain under the
// test's control, for a test that ends open streams the way shutdown does.
func newTestServerWithDrain(t *testing.T, source dashboard.Source, after dashboard.AfterFunc, drain *api.Drain, configure ...func(*dashboard.Service)) (srv string, sessionCookie *http.Cookie, service *dashboard.Service) {
	t.Helper()

	return newTestServerWrapped(t, source, after, drain, func(h http.Handler) http.Handler { return h }, configure...)
}

// newTestServerWrapped is newTestServerWithDrain with the whole API behind wrap,
// for a test that acts at a fixed point inside a request.
func newTestServerWrapped(t *testing.T, source dashboard.Source, after dashboard.AfterFunc, drain *api.Drain, wrap func(http.Handler) http.Handler, configure ...func(*dashboard.Service)) (srv string, sessionCookie *http.Cookie, service *dashboard.Service) {
	t.Helper()
	buildSources := func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL == "" {
			return nil
		}

		return []dashboard.Source{source}
	}

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "app.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	authStore := authpkg.NewStore(db)
	require.NoError(t, authStore.Init(t.Context()))

	wa, err := webauthn.New(&webauthn.Config{
		RPID:          testRPID,
		RPDisplayName: "Forge Board Test",
		RPOrigins:     []string{testOrigin},
	})
	require.NoError(t, err)
	authService := authpkg.NewService(wa, authStore)

	cipher, err := settingspkg.NewCipher(testEncryptionKey(t))
	require.NoError(t, err)
	settingsStore := settingspkg.NewStore(db, cipher)
	require.NoError(t, settingsStore.Init(t.Context()))

	service = dashboard.NewService(time.Hour)
	service.SetWebhookDebounceTimer(after)
	for _, c := range configure {
		c(service)
	}
	t.Cleanup(service.Stop)

	appCtx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	mux := api.NewMux(api.Deps{
		Version:       testVersion,
		AuthService:   authService,
		AuthStore:     authStore,
		SettingsStore: settingsStore,
		Service:       service,
		BuildSources:  buildSources,
		AppContext:    appCtx,
		Drain:         drain,
	})
	testSrv := httptest.NewServer(wrap(mux))
	t.Cleanup(testSrv.Close)
	testSettingsStores.Store(testSrv.URL, settingsStore)
	t.Cleanup(func() { testSettingsStores.Delete(testSrv.URL) })

	sessionCookie, _, _ = registerViaRealCeremony(t, testSrv)

	putReq, err := http.NewRequest(http.MethodPut, testSrv.URL+"/api/v1/settings", strings.NewReader(`{"forgejoUrl":"https://placeholder-token.test"}`))
	require.NoError(t, err)
	putReq.AddCookie(sessionCookie)
	putReq.Header.Set("Content-Type", "application/json")
	putResp, err := testClient(t).Do(putReq)
	require.NoError(t, err)
	_ = putResp.Body.Close()
	require.Equal(t, http.StatusOK, putResp.StatusCode)

	return testSrv.URL, sessionCookie, service
}

func webhookCredentials(t *testing.T, srvURL string, sessionCookie *http.Cookie) (token, secret string) {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/settings", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	return storedWebhookCredentials(t, srvURL)
}

func TestGitHubWebhook_ValidSignature_TriggersRefreshAndReturns204(t *testing.T) {
	t.Parallel()

	srvURL, calls, sessionCookie := newTestServerWithCountingSource(t)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)
	before := calls.Load()

	body := []byte(`{"action":"opened"}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	require.Eventually(t, func() bool { return calls.Load() > before }, time.Second, 10*time.Millisecond, "a verified webhook delivery should trigger an immediate refresh")
}

// dashboardRepoStatus mirrors the API's per-repo shape on
// GET /api/v1/dashboard's own "repos" field — a local copy rather than an
// import from internal/api, since that field lives on a response DTO the
// api package builds, not on dashboard.Snapshot itself.
type dashboardRepoStatus struct {
	Forge      string `json:"forge"`
	FullName   string `json:"fullName"`
	HasWebhook bool   `json:"hasWebhook"`
}

func dashboardRepos(t *testing.T, srvURL string, sessionCookie *http.Cookie) []dashboardRepoStatus {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard", nil)
	require.NoError(t, err)
	req.AddCookie(sessionCookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	var body struct {
		Repos []dashboardRepoStatus `json:"repos"`
	}
	require.NoError(t, readJSON(resp, &body))

	return body.Repos
}

func TestGitHubWebhook_VerifiedDelivery_MarksRepoAsHavingAWebhookOnTheDashboard(t *testing.T) {
	t.Parallel()

	source := &repoCountingSource{fetchCalls: &atomic.Int64{}}
	srvURL, sessionCookie := newTestServerWithSource(t, source)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)

	require.Eventually(t, func() bool {
		repos := dashboardRepos(t, srvURL, sessionCookie)

		return assert.ObjectsAreEqual([]dashboardRepoStatus{{Forge: "github", FullName: "alrayyes/tempus-fugit", HasWebhook: false}}, repos)
	}, pollBudget, 10*time.Millisecond, "the tracked repo should start out without a confirmed webhook")

	body := []byte(`{"action":"opened","repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit","owner":{"login":"alrayyes"}}}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	require.Eventually(t, func() bool {
		repos := dashboardRepos(t, srvURL, sessionCookie)

		return assert.ObjectsAreEqual([]dashboardRepoStatus{{Forge: "github", FullName: "alrayyes/tempus-fugit", HasWebhook: true}}, repos)
	}, pollBudget, 10*time.Millisecond, "a verified delivery for the repo should flip it to having a confirmed webhook")
}

// staticHasWebhookSource reports one repo with HasWebhook already true
// straight from Fetch — the shape a live forge-API check (#238) reports,
// as opposed to repoCountingSource's zero-value false that only flips
// once settings.Store records a real delivery. Used to prove
// buildDashboardResponse treats the two signals as an OR, not "delivery
// table only."
type staticHasWebhookSource struct{}

func (s *staticHasWebhookSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *staticHasWebhookSource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/tempus-fugit", HasWebhook: true}},
	}
}

func TestDashboard_LiveDetectedWebhook_ReportsHasWebhookTrueWithNoDeliveryRecorded(t *testing.T) {
	t.Parallel()

	srvURL, sessionCookie := newTestServerWithSource(t, &staticHasWebhookSource{})

	require.Eventually(t, func() bool {
		repos := dashboardRepos(t, srvURL, sessionCookie)

		return assert.ObjectsAreEqual([]dashboardRepoStatus{{Forge: "github", FullName: "alrayyes/tempus-fugit", HasWebhook: true}}, repos)
	}, pollBudget, 10*time.Millisecond, "a live-detected webhook should report as confirmed even with zero deliveries ever recorded")
}

func TestGitHubWebhook_MissingSignature_Refused(t *testing.T) {
	t.Parallel()

	srvURL, calls, sessionCookie := newTestServerWithCountingSource(t)
	token, _ := webhookCredentials(t, srvURL, sessionCookie)
	before := calls.Load()

	resp, err := testClient(t).Post(srvURL+"/api/webhooks/github/"+token, "application/json", strings.NewReader(`{"action":"opened"}`))
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
	time.Sleep(50 * time.Millisecond)
	assert.Equal(t, before, calls.Load(), "an unverified delivery must never trigger a refresh")
}

func TestGitHubWebhook_WrongSecret_Refused(t *testing.T) {
	t.Parallel()

	srvURL, calls, sessionCookie := newTestServerWithCountingSource(t)
	token, _ := webhookCredentials(t, srvURL, sessionCookie)
	before := calls.Load()

	body := []byte(`{"action":"opened"}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, "not-the-real-secret"))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
	time.Sleep(50 * time.Millisecond)
	assert.Equal(t, before, calls.Load())
}

func TestGitHubWebhook_TamperedBody_Refused(t *testing.T) {
	t.Parallel()

	srvURL, _, sessionCookie := newTestServerWithCountingSource(t)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)

	signedBody := []byte(`{"action":"opened"}`)
	sentBody := []byte(`{"action":"closed"}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(sentBody)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(signedBody, secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestGitHubWebhook_UnknownToken_Returns404(t *testing.T) {
	t.Parallel()

	srvURL, _, _ := newTestServerWithCountingSource(t)

	body := []byte(`{"action":"opened"}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/not-a-real-token", strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, "whatever"))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

func TestForgejoWebhook_ValidForgejoSignatureHeader_TriggersRefresh(t *testing.T) {
	t.Parallel()

	srvURL, calls, sessionCookie := newTestServerWithCountingSource(t)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)
	before := calls.Load()

	body := []byte(`{"action":"opened"}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/forgejo/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Forgejo-Signature", hexHMAC(body, secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	require.Eventually(t, func() bool { return calls.Load() > before }, time.Second, 10*time.Millisecond)
}

func TestForgejoWebhook_ValidGiteaSignatureHeaderFallback_TriggersRefresh(t *testing.T) {
	t.Parallel()

	srvURL, calls, sessionCookie := newTestServerWithCountingSource(t)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)
	before := calls.Load()

	body := []byte(`{"action":"opened"}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/forgejo/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	// No X-Forgejo-Signature here — an instance whose webhook was set up
	// with the legacy "Gitea" type only ever sends this one.
	req.Header.Set("X-Gitea-Signature", hexHMAC(body, secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	require.Eventually(t, func() bool { return calls.Load() > before }, time.Second, 10*time.Millisecond)
}

func TestForgejoWebhook_MissingSignature_Refused(t *testing.T) {
	t.Parallel()

	srvURL, calls, sessionCookie := newTestServerWithCountingSource(t)
	token, _ := webhookCredentials(t, srvURL, sessionCookie)
	before := calls.Load()

	resp, err := testClient(t).Post(srvURL+"/api/webhooks/forgejo/"+token, "application/json", strings.NewReader(`{"action":"opened"}`))
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
	time.Sleep(50 * time.Millisecond)
	assert.Equal(t, before, calls.Load())
}

func TestForgejoWebhook_WrongSecret_Refused(t *testing.T) {
	t.Parallel()

	srvURL, _, sessionCookie := newTestServerWithCountingSource(t)
	token, _ := webhookCredentials(t, srvURL, sessionCookie)

	body := []byte(`{"action":"opened"}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/forgejo/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Forgejo-Signature", hexHMAC(body, "not-the-real-secret"))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestForgejoWebhook_UnknownToken_Returns404(t *testing.T) {
	t.Parallel()

	srvURL, _, _ := newTestServerWithCountingSource(t)

	body := []byte(`{"action":"opened"}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/forgejo/not-a-real-token", strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Forgejo-Signature", hexHMAC(body, "whatever"))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

func TestGitHubWebhook_PayloadNamesARepo_TriggersOnlyAScopedRefresh(t *testing.T) {
	t.Parallel()

	// Real incident: a webhook for one repository in a many-repo account
	// triggered a full account-wide refresh, repeatedly enough to exhaust
	// the account's shared GitHub rate-limit budget. The payload already
	// names the repo that changed; a scoped refresh should use it instead
	// of re-fetching every tracked repo.
	source := &repoCountingSource{fetchCalls: &atomic.Int64{}}
	srvURL, sessionCookie := newTestServerWithSource(t, source)
	require.Eventually(t, func() bool { return source.fetchCalls.Load() >= 1 }, time.Second, 5*time.Millisecond, "Ensure should have fetched at least once already")
	fetchesBeforeWebhook := source.fetchCalls.Load()

	token, secret := webhookCredentials(t, srvURL, sessionCookie)
	body := []byte(`{"action":"opened","repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit","owner":{"login":"alrayyes"}}}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	require.Eventually(t, func() bool { return source.repoFetchCallCount("alrayyes/tempus-fugit") >= 1 }, time.Second, 10*time.Millisecond,
		"a webhook naming a repo should trigger a scoped refresh for it")
	assert.Equal(t, fetchesBeforeWebhook, source.fetchCalls.Load(), "a scoped refresh must not also trigger a full account-wide fetch")
}

func TestGitHubWebhook_PayloadWithNoRepository_FallsBackToFullRefresh(t *testing.T) {
	t.Parallel()

	// The "ping" event Forgejo/GitHub send when a webhook is first created,
	// and any payload shape this handler doesn't recognize, should still
	// result in a refresh — just the account-wide one, not silently
	// nothing.
	srvURL, calls, sessionCookie := newTestServerWithCountingSource(t)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)
	before := calls.Load()

	body := []byte(`{"zen":"Responsive is better than fast."}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	require.Eventually(t, func() bool { return calls.Load() > before }, time.Second, 10*time.Millisecond,
		"a payload with no repository field should still fall back to a full refresh")
}

func TestWebhook_RefreshSurvivesTheTriggeringRequestEnding(t *testing.T) {
	t.Parallel()

	// Real incident: a webhook delivery to an account with many tracked
	// repos took long enough that the sender (Forgejo) gave up waiting
	// and closed the connection mid-refresh — tying the refresh to the
	// request's own context meant that canceled every in-flight forge
	// fetch, so the webhook accomplished nothing.
	//
	// Nothing here is timed: the refresh stays blocked until the test
	// releases it, and the timeout only turns a hang into a failure.
	const hang = 10 * time.Second
	calls := &atomic.Int64{}
	source := &gatedCountingSource{calls: calls}
	srvURL, sessionCookie, service := newTestServerWithService(t, source, func(d time.Duration, f func()) func() bool {
		return time.AfterFunc(d, f).Stop
	})
	// A delivery landing while the first refresh runs would be folded into that
	// run, on its context rather than the one the handler chose.
	require.Eventually(t, service.FirstRefreshDone, hang, 5*time.Millisecond, "Ensure should have fetched at least once already")
	// FirstRefreshDone turns true before that run has ended. A synchronous
	// refresh returns only once none is running.
	require.True(t, service.RefreshNow(t.Context()))

	token, secret := webhookCredentials(t, srvURL, sessionCookie)
	before := calls.Load()
	release := source.hold()
	// Registered after the server, so it runs first: a handler still waiting on
	// the refresh would otherwise hold up the server's Close.
	t.Cleanup(release)

	body := []byte(`{"action":"opened"}`)
	reqCtx, cancelReq := context.WithTimeout(t.Context(), hang)
	defer cancelReq()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))

	resp, err := testClient(t).Do(req)
	require.NoError(t, err, "the delivery should be acknowledged while the refresh it triggers is still blocked")
	_ = resp.Body.Close()
	assert.Equal(t, http.StatusNoContent, resp.StatusCode)

	// The sender hangs up right after getting its response — real Forgejo
	// deliveries don't wait around either. The server ended the request's own
	// context when the handler returned, which is what a refresh tied to it
	// would trip on; this client-side cancel doesn't reach the server.
	cancelReq()
	release()

	require.Eventually(t, func() bool {
		forges := service.Get().Forges

		return calls.Load() > before && len(forges) == 1 && forges[0].Reachable && forges[0].RepoCount == int(before)+1
	}, hang, 5*time.Millisecond, "the refresh should complete, and reach the board, after the request that triggered it ends")
}

// TestGitHubWebhook_InvalidSignature_LogsForgeEventAndDeliveryID is a
// regression test for a real incident: webhooks were enabled and firing,
// but there was no way to tell from the process's own logs whether a
// delivery even arrived, let alone why it didn't visibly refresh anything
// — the same "can't diagnose from the outside" gap LOG_LEVEL's own
// request logging exists to close for outbound calls. Deliberately not
// t.Parallel(): it swaps the global slog default, which only stays safe
// while every other test in the package is still blocked at its own
// t.Parallel() call rather than actually running (Go's testing package
// runs every non-parallel test to completion before any parallel one's
// body proceeds past that call), so no other test's own logging can land
// in the captured buffer.
func TestGitHubWebhook_InvalidSignature_LogsForgeEventAndDeliveryID(t *testing.T) {
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	srvURL, _, sessionCookie := newTestServerWithCountingSource(t)
	token, _ := webhookCredentials(t, srvURL, sessionCookie)

	body := []byte(`{"action":"opened"}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256=not-the-real-signature")
	req.Header.Set("X-GitHub-Delivery", "test-delivery-id-123")
	req.Header.Set("X-GitHub-Event", "issues")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusUnauthorized, resp.StatusCode)

	logged := logs.String()
	assert.Contains(t, logged, "webhook signature invalid")
	assert.Contains(t, logged, "forge=github")
	assert.Contains(t, logged, "event=issues")
	assert.Contains(t, logged, "delivery=test-delivery-id-123")
}

// TestWebhook_CommentDelivery_TriggersOnlyAScopedRefresh pins that a comment
// event is accepted and refreshes just the repo it names (#1552). The
// receiver has no event allow-list; the events the forge sends are chosen by
// the hook's own subscription, so a comment delivery takes the same path as a
// pull_request one.
func TestWebhook_CommentDelivery_TriggersOnlyAScopedRefresh(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name      string
		forge     string
		sigHeader string
		sigPrefix string
		evHeader  string
		event     string
	}{
		{"github issue_comment", "github", "X-Hub-Signature-256", "sha256=", "X-GitHub-Event", "issue_comment"},
		{"github pull_request_review", "github", "X-Hub-Signature-256", "sha256=", "X-GitHub-Event", "pull_request_review"},
		{"github pull_request_review_comment", "github", "X-Hub-Signature-256", "sha256=", "X-GitHub-Event", "pull_request_review_comment"},
		{"github pull_request_review_thread", "github", "X-Hub-Signature-256", "sha256=", "X-GitHub-Event", "pull_request_review_thread"},
		{"forgejo issue_comment", "forgejo", "X-Forgejo-Signature", "", "X-Forgejo-Event", "issue_comment"},
		{"forgejo pull_request_comment", "forgejo", "X-Forgejo-Signature", "", "X-Forgejo-Event", "pull_request_comment"},
		{"gitea-named header", "forgejo", "X-Gitea-Signature", "", "X-Gitea-Event", "issue_comment"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			source := &repoCountingSource{fetchCalls: &atomic.Int64{}, forge: dashboard.Forge(tc.forge)}
			srvURL, sessionCookie := newTestServerWithSource(t, source)
			require.Eventually(t, func() bool { return source.fetchCalls.Load() >= 1 }, time.Second, 5*time.Millisecond)
			fetchesBefore := source.fetchCalls.Load()

			token, secret := webhookCredentials(t, srvURL, sessionCookie)
			body := []byte(`{"action":"created","issue":{"number":3},"comment":{"id":9},"repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit","owner":{"login":"alrayyes"}}}`)
			req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/"+tc.forge+"/"+token, strings.NewReader(string(body)))
			require.NoError(t, err)
			req.Header.Set(tc.sigHeader, tc.sigPrefix+hexHMAC(body, secret))
			req.Header.Set(tc.evHeader, tc.event)
			resp, err := testClient(t).Do(req)
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()

			assert.Equal(t, http.StatusNoContent, resp.StatusCode)
			require.Eventually(t, func() bool { return source.repoFetchCallCount("alrayyes/tempus-fugit") >= 1 }, time.Second, 10*time.Millisecond,
				"a comment delivery should trigger a scoped refresh for its repo")
			assert.Equal(t, fetchesBefore, source.fetchCalls.Load(), "a scoped refresh must not also trigger a full fetch")
		})
	}
}

// heldTimers is a debounce timer that never fires on its own: the test fires
// what is armed, so a burst of deliveries is judged without waiting on a clock.
type heldTimers struct {
	mu    sync.Mutex
	armed []func()
}

func (h *heldTimers) After(_ time.Duration, f func()) func() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	i := len(h.armed)
	h.armed = append(h.armed, f)

	return func() bool {
		h.mu.Lock()
		defer h.mu.Unlock()
		h.armed[i] = nil

		return true
	}
}

func (h *heldTimers) fireAll() {
	h.mu.Lock()
	armed := h.armed
	h.armed = nil
	h.mu.Unlock()
	for _, f := range armed {
		if f != nil {
			f()
		}
	}
}

func TestGitHubWebhook_TenDeliveriesForOneRepo_CauseOneScopedRefresh(t *testing.T) {
	t.Parallel()

	timers := &heldTimers{}
	source := &repoCountingSource{fetchCalls: &atomic.Int64{}}
	srvURL, sessionCookie := newTestServerWithDebounceTimer(t, source, timers.After)
	require.Eventually(t, func() bool { return source.fetchCalls.Load() >= 1 }, time.Second, 5*time.Millisecond, "Ensure should have fetched at least once already")
	token, secret := webhookCredentials(t, srvURL, sessionCookie)

	body := []byte(`{"action":"synchronize","repository":{"full_name":"alrayyes/burst","name":"burst","owner":{"login":"alrayyes"}}}`)
	client := testClient(t)
	for range 10 {
		req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
		require.NoError(t, err)
		req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
		resp, err := client.Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusNoContent, resp.StatusCode)
	}
	// The handler queues each refresh from its own goroutine, so wait for the
	// last of them to have armed before the window closes.
	require.Eventually(t, func() bool {
		timers.mu.Lock()
		defer timers.mu.Unlock()
		live := 0
		for _, f := range timers.armed {
			if f != nil {
				live++
			}
		}

		return len(timers.armed) >= 10 && live == 1
	}, 5*time.Second, 5*time.Millisecond)

	timers.fireAll()

	require.Eventually(t, func() bool { return source.repoFetchCallCount("alrayyes/burst") >= 1 }, time.Second, 5*time.Millisecond)
	assert.Equal(t, int64(1), source.repoFetchCallCount("alrayyes/burst"), "ten deliveries in one window are one scoped refresh")
}

func TestGitHubWebhook_NoDashboardRunning_StartsOneAndRefreshesTheRepo(t *testing.T) {
	t.Parallel()

	timers := &heldTimers{}
	source := &repoCountingSource{fetchCalls: &atomic.Int64{}}
	srvURL, sessionCookie, service := newTestServerWithService(t, source, timers.After)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)
	service.Stop()
	require.False(t, service.Running())

	body := []byte(`{"action":"opened","repository":{"full_name":"alrayyes/a","name":"a","owner":{"login":"alrayyes"}}}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC(body, secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusNoContent, resp.StatusCode)
	assert.True(t, service.Running(), "a delivery with saved settings starts the dashboard")

	require.Eventually(t, func() bool {
		timers.mu.Lock()
		defer timers.mu.Unlock()

		return len(timers.armed) >= 1
	}, 5*time.Second, 5*time.Millisecond)
	timers.fireAll()
	require.Eventually(t, func() bool { return source.repoFetchCallCount("alrayyes/a") >= 1 }, 5*time.Second, 5*time.Millisecond, "the refresh the delivery asked for runs")
}
