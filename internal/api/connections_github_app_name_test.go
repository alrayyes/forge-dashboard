package api_test

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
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
}

func (n *namesVerifier) Verify(_ context.Context, appID int64, key string) (api.GitHubAppIdentity, error) {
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

func (n *namesVerifier) askedFor(appID int64) int {
	n.mu.Lock()
	defer n.mu.Unlock()

	return n.asked[appID]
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

	assert.Equal(t, 1, verifier.askedFor(111))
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
	secrets := []string{"ENTERED-CLIENT-SECRET", "ENTERED-PRIVATE-KEY"}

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
