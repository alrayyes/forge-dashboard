package api_test

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// namesVerifier answers GET /app with a name per App ID, and counts the asks.
type namesVerifier struct {
	mu    sync.Mutex
	names map[int64]string
	err   error
	asked map[int64]int
	keys  map[int64]string
	delay time.Duration
}

func (n *namesVerifier) Verify(_ context.Context, appID int64, key string) (api.GitHubAppIdentity, error) {
	time.Sleep(n.delay)

	n.mu.Lock()
	defer n.mu.Unlock()

	if n.asked == nil {
		n.asked, n.keys = map[int64]int{}, map[int64]string{}
	}

	n.asked[appID]++
	n.keys[appID] = key

	if n.err != nil {
		return api.GitHubAppIdentity{}, n.err
	}

	return api.GitHubAppIdentity{ID: appID, Name: n.names[appID]}, nil
}

// askedForServerApp is how many times GitHub was asked about app 111.
func (n *namesVerifier) askedForServerApp() int {
	n.mu.Lock()
	defer n.mu.Unlock()

	return n.asked[111]
}

func (n *namesVerifier) keyFor(appID int64) string {
	n.mu.Lock()
	defer n.mu.Unlock()

	return n.keys[appID]
}

// serverAppWithKey is serverApp with the private key its variables hold.
func serverAppWithKey(verifier api.GitHubAppVerifier) func(*api.Deps) {
	return func(d *api.Deps) {
		serverApp(d)
		d.GitHubServerApp.PrivateKeyPEM = "SERVER-KEY-VALUE"
		d.GitHubAppVerifier = verifier
	}
}

// withClock makes the cached names expire by a clock the test moves.
func withClock(verifier api.GitHubAppVerifier, clock *atomic.Int64) func(*api.Deps) {
	return func(d *api.Deps) {
		serverAppWithKey(verifier)(d)
		d.ManifestNow = func() time.Time { return time.Unix(clock.Load(), 0) }
	}
}

func TestGitHubApp_ServerApp_IsNamedFromGitHub(t *testing.T) {
	t.Parallel()

	verifier := &namesVerifier{names: map[int64]string{111: "Server App"}}
	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, serverAppWithKey(verifier))
	cookie, _, _ := registerViaRealCeremony(t, srv)

	got, _ := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	assert.Equal(t, "Server App", got.App.Name)
	assert.Equal(t, "SERVER-KEY-VALUE", verifier.keyFor(111), "GitHub is asked as the server's app")
}

func TestGitHubApp_SavedApp_NamesTheServerFallback(t *testing.T) {
	t.Parallel()

	verifier := &namesVerifier{names: map[int64]string{111: "Server App", 222: "Saved app"}}
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, serverAppWithKey(verifier))
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))

	got, _ := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	require.NotNil(t, got.App.Fallback)
	assert.Equal(t, "Server App", got.App.Fallback.Name)
}

func TestGitHubApp_ServerAppName_WhenGitHubFails_IsEmptyAndTheRequestStillWorks(t *testing.T) {
	t.Parallel()

	verifier := &namesVerifier{err: errors.New("github is down")}
	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, serverAppWithKey(verifier))
	cookie, _, _ := registerViaRealCeremony(t, srv)

	got, _ := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	assert.Empty(t, got.App.Name)
	assert.EqualValues(t, 111, got.App.AppID)
}

func TestGitHubApp_ServerAppName_IsAskedForOncePerApp(t *testing.T) {
	t.Parallel()

	verifier := &namesVerifier{names: map[int64]string{111: "Server App"}}
	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, serverAppWithKey(verifier))
	cookie, _, _ := registerViaRealCeremony(t, srv)

	getApp(t, srv.URL, cookie)
	getApp(t, srv.URL, cookie)

	assert.Equal(t, 1, verifier.askedForServerApp())
}

func TestGitHubApp_ServerAppName_WhenGitHubFails_IsNotAskedAgainForAMinute(t *testing.T) {
	t.Parallel()

	var clock atomic.Int64

	clock.Store(1_000_000)

	verifier := &namesVerifier{err: errors.New("github is down")}
	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, withClock(verifier, &clock))
	cookie, _, _ := registerViaRealCeremony(t, srv)

	getApp(t, srv.URL, cookie)
	getApp(t, srv.URL, cookie)
	assert.Equal(t, 1, verifier.askedForServerApp(), "a failure is remembered, so no GET waits on GitHub again")

	clock.Add(59)
	getApp(t, srv.URL, cookie)
	assert.Equal(t, 1, verifier.askedForServerApp(), "still inside the minute")

	clock.Add(2)
	getApp(t, srv.URL, cookie)
	assert.Equal(t, 2, verifier.askedForServerApp(), "asked again once the minute has passed")
}

func TestGitHubApp_ServerAppName_IsKeptForAnHour(t *testing.T) {
	t.Parallel()

	var clock atomic.Int64

	clock.Store(1_000_000)

	verifier := &namesVerifier{names: map[int64]string{111: "Server App"}}
	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, withClock(verifier, &clock))
	cookie, _, _ := registerViaRealCeremony(t, srv)

	getApp(t, srv.URL, cookie)
	clock.Add(3599)
	getApp(t, srv.URL, cookie)
	assert.Equal(t, 1, verifier.askedForServerApp(), "inside the hour")

	clock.Add(2)
	getApp(t, srv.URL, cookie)
	assert.Equal(t, 2, verifier.askedForServerApp(), "asked again after the hour")
}

func TestGitHubApp_ServerAppName_ConcurrentReadsMakeOneCall(t *testing.T) {
	t.Parallel()

	verifier := &namesVerifier{names: map[int64]string{111: "Server App"}, delay: 100 * time.Millisecond}
	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, serverAppWithKey(verifier))
	cookie, _, _ := registerViaRealCeremony(t, srv)

	var wg sync.WaitGroup

	for range 5 {
		wg.Go(func() { getApp(t, srv.URL, cookie) })
	}

	wg.Wait()

	assert.Equal(t, 1, verifier.askedForServerApp())
}

// logsOf runs fn with the default logger writing to a buffer and answers what
// was logged. Tests using it are not parallel: the logger is process-wide.
func logsOf(t *testing.T, fn func()) string {
	t.Helper()

	var buf bytes.Buffer

	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})))

	defer slog.SetDefault(prev)

	fn()

	return buf.String()
}

func TestGitHubApp_Secrets_NeverReachTheLogsOrErrorsOfPutDeleteOrApply(t *testing.T) {
	secrets := []string{"ENTERED-CLIENT-SECRET", "ENTERED-PRIVATE-KEY", "ENTERED-WEBHOOK-SECRET"}

	for name, scenario := range map[string]struct {
		verifier *fakeAppVerifier
		runtime  *fakeAppRuntime
		method   string
		body     string
	}{
		"put saved":         {&fakeAppVerifier{identity: enteredIdentity()}, &fakeAppRuntime{}, http.MethodPut, saveBody},
		"put key refused":   {&fakeAppVerifier{err: api.ErrGitHubAppKeyRejected}, &fakeAppRuntime{}, http.MethodPut, saveBody},
		"put unreachable":   {&fakeAppVerifier{err: api.ErrGitHubAppUnreachable}, &fakeAppRuntime{}, http.MethodPut, saveBody},
		"put apply fails":   {&fakeAppVerifier{identity: enteredIdentity()}, &fakeAppRuntime{err: errors.New("switch failed")}, http.MethodPut, saveBody},
		"delete":            {&fakeAppVerifier{}, &fakeAppRuntime{}, http.MethodDelete, ""},
		"delete and failed": {&fakeAppVerifier{}, &fakeAppRuntime{err: errors.New("remove failed")}, http.MethodDelete, ""},
	} {
		t.Run(name, func(t *testing.T) {
			f := newSaveFixture(t, scenario.verifier, scenario.runtime)
			scenario.runtime.store = f.store

			if scenario.method == http.MethodDelete {
				require.NoError(t, f.store.SaveGitHubApp(t.Context(), settingspkg.GitHubApp{
					ID: 222, ClientID: "Iv1.entered", ClientSecret: "ENTERED-CLIENT-SECRET",
					PrivateKeyPEM: "ENTERED-PRIVATE-KEY", WebhookSecret: "ENTERED-WEBHOOK-SECRET", Slug: "entered-app",
				}))
			}

			var answer string

			logs := logsOf(t, func() {
				resp := doJSON(t, scenario.method, f.srv+appURL, scenario.body, f.cookie)
				defer func() { _ = resp.Body.Close() }()

				answer = readAll(t, resp)
			})

			for _, secret := range secrets {
				assert.NotContains(t, logs, secret, "log")
				assert.NotContains(t, answer, secret, "answer")
			}
		})
	}
}
