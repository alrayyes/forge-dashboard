package api_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeAppRuntime is the running board's GitHub App. Apply moves it to what
// the test says the store now holds.
type fakeAppRuntime struct {
	mu      sync.Mutex
	now     api.GitHubAppInUse
	next    api.GitHubAppInUse
	applied api.GitHubAppApplied
	calls   int
	err     error
	store   interface{ DeleteGitHubApp(context.Context) error }
}

func (f *fakeAppRuntime) Current() api.GitHubAppInUse {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.now
}

func (f *fakeAppRuntime) Apply(context.Context) (api.GitHubAppApplied, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.err != nil {
		return api.GitHubAppApplied{}, f.err
	}
	f.now = f.next

	return f.applied, nil
}

// Remove is the DELETE: the store loses the app, then the runtime moves.
func (f *fakeAppRuntime) Remove(ctx context.Context) (api.GitHubAppApplied, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.err != nil {
		return api.GitHubAppApplied{}, f.err
	}
	if err := f.store.DeleteGitHubApp(ctx); err != nil {
		return api.GitHubAppApplied{}, fmt.Errorf("delete: %w", err)
	}
	f.now = f.next

	return f.applied, nil
}

func (f *fakeAppRuntime) callCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.calls
}

func TestGitHubApp_Delete_AppliesTheServerAppAtOnce(t *testing.T) {
	t.Parallel()

	server := api.ServerGitHubApp{ID: 111, ClientID: "Iv1.server", Slug: "server-app"}
	runtime := &fakeAppRuntime{
		now:  api.GitHubAppInUse{Configured: true, Source: "saved", ID: 222, ClientID: "Iv1.saved", Slug: "saved-app", Server: server},
		next: api.GitHubAppInUse{Configured: true, Source: "server", ID: 111, ClientID: "Iv1.server", Slug: "server-app", Server: server},
	}
	var rebuilt int
	var mu sync.Mutex
	build := func(settingspkg.Credentials) []dashboard.Source {
		mu.Lock()
		rebuilt++
		mu.Unlock()

		return nil
	}
	srv, _, _, store := newTestServerWithSettingsStore(t, build, false, 0, func(d *api.Deps) { d.GitHubAppRuntime = runtime })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))
	runtime.store = store

	resp := doJSON(t, http.MethodDelete, srv.URL+appURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var change api.GitHubAppChange
	require.NoError(t, readJSON(resp, &change))
	require.NotNil(t, change.Status.App)
	assert.Equal(t, "server", change.Status.App.Source)
	assert.True(t, change.Status.App.Active, "no restart is needed")
	assert.Equal(t, 1, runtime.callCount())
	mu.Lock()
	defer mu.Unlock()
	assert.Equal(t, 1, rebuilt, "the sources are rebuilt for the app now in use")
}

func TestGitHubApp_Delete_ReportsWhatChangingTheAppRemoved(t *testing.T) {
	t.Parallel()

	revoked := true
	runtime := &fakeAppRuntime{
		now:     api.GitHubAppInUse{Configured: true, Source: "saved", ID: 222},
		next:    api.GitHubAppInUse{},
		applied: api.GitHubAppApplied{SignInRemoved: true, Revoked: &revoked},
	}
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) { d.GitHubAppRuntime = runtime })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))
	runtime.store = store

	resp := doJSON(t, http.MethodDelete, srv.URL+appURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var change api.GitHubAppChange
	require.NoError(t, readJSON(resp, &change))
	assert.True(t, change.SignInRemoved)
	require.NotNil(t, change.Revoked)
	assert.True(t, *change.Revoked)
	assert.Nil(t, change.Status.App)
}

func TestGitHubApp_TheStatusReadsTheAppInUseNow(t *testing.T) {
	t.Parallel()

	runtime := &fakeAppRuntime{now: api.GitHubAppInUse{Configured: true, Source: "saved", ID: 222}}
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) { d.GitHubAppRuntime = runtime })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))

	got, _ := getApp(t, srv.URL, cookie)

	require.NotNil(t, got.App)
	assert.True(t, got.App.Active)
}

// Removing the app is idempotent and Apply reads the store again, so a failure
// to apply is answered with something the person can retry, not a restart.
func TestGitHubApp_Delete_ARemovalThatFailsAsksToTryAgain(t *testing.T) {
	t.Parallel()

	runtime := &fakeAppRuntime{err: errors.New("boom")}
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) { d.GitHubAppRuntime = runtime })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))
	runtime.store = store

	resp := doJSON(t, http.MethodDelete, srv.URL+appURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusInternalServerError, resp.StatusCode)
	var body struct{ Error string }
	require.NoError(t, readJSON(resp, &body))
	assert.Contains(t, body.Error, "try again")
	assert.NotContains(t, body.Error, "restart")
	assert.NotContains(t, body.Error, "boom")

	runtime.mu.Lock()
	runtime.err = nil
	runtime.mu.Unlock()
	retry := doJSON(t, http.MethodDelete, srv.URL+appURL, "", cookie)
	defer func() { _ = retry.Body.Close() }()
	assert.Equal(t, http.StatusOK, retry.StatusCode, "the same request works the second time")
}

func TestGitHubApp_Delete_ASourceRebuildThatFailsAsksToTryAgain(t *testing.T) {
	t.Parallel()

	runtime := &fakeAppRuntime{}
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.GitHubAppRuntime = runtime
		d.DisconnectTimeout = time.Nanosecond
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveGitHubApp(t.Context(), savedApp()))
	runtime.store = store

	resp := doJSON(t, http.MethodDelete, srv.URL+appURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusInternalServerError, resp.StatusCode)
	var body struct{ Error string }
	require.NoError(t, readJSON(resp, &body))
	assert.Contains(t, body.Error, "try again")
}
