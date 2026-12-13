package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func runtimeSavedApp() settings.GitHubApp {
	return settings.GitHubApp{ID: 2, ClientID: "c2", ClientSecret: "s2", PrivateKeyPEM: "saved-key", Slug: "saved", Name: "Saved", Owner: "octo", WebhookSecret: "w"}
}

// revokeServer answers GitHub's grant revocation and remembers which client asked.
func revokeServer(t *testing.T, status int) (oauth.GitHubURLs, func() []string) {
	t.Helper()

	var (
		mu   sync.Mutex
		seen []string
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.URL.Path)
		mu.Unlock()
		w.WriteHeader(status)
	}))
	t.Cleanup(srv.Close)

	return oauth.GitHubURLs{Web: srv.URL, API: srv.URL}, func() []string {
		mu.Lock()
		defer mu.Unlock()

		return append([]string(nil), seen...)
	}
}

func newRuntime(t *testing.T, store *settings.Store, urls oauth.GitHubURLs, start githubAppIdentity) (*githubAppRuntime, *oauth.GitHub) {
	t.Helper()

	gh := oauth.NewGitHubAt(t.Context(), start.ClientID, start.ClientSecret, "https://dash.example.com/cb", store, urls)

	return newGitHubAppRuntime(store, serverIdentity, start, gh), gh
}

func linkGitHub(t *testing.T, store *settings.Store, instance string) {
	t.Helper()
	require.NoError(t, store.SaveOAuthToken(t.Context(), "github", instance,
		&oauth2.Token{AccessToken: "at", RefreshToken: "rt", Expiry: time.Now().Add(time.Hour)}))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 9, AccountLogin: "octo"}))
}

func TestGitHubAppRuntime_SavingAnAppWhenThereWasNone_AppliesItAtOnce(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	rt, gh := newRuntime(t, store, oauth.GitHubURLs{}, githubAppIdentity{})
	assert.False(t, gh.Configured())
	require.NoError(t, store.SaveGitHubApp(t.Context(), runtimeSavedApp()))

	applied, err := rt.Apply(t.Context())

	require.NoError(t, err)
	assert.False(t, applied.SignInRemoved)
	assert.Nil(t, applied.Revoked)
	assert.True(t, gh.Configured(), "Connect GitHub works without a restart")
	id, key := rt.app()
	assert.Equal(t, int64(2), id)
	assert.Equal(t, []byte("saved-key"), key)
	cur := rt.Current()
	assert.Equal(t, "saved", cur.Source)
	assert.True(t, cur.Configured)
	assert.Equal(t, int64(1), cur.Server.ID)
}

func TestGitHubAppRuntime_ANewAppIDRevokesAndForgetsWhatTheOldOneGranted(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	urls, asked := revokeServer(t, http.StatusNoContent)
	rt, _ := newRuntime(t, store, urls, serverIdentity)
	linkGitHub(t, store, urls.Web)
	require.NoError(t, store.SaveGitHubApp(t.Context(), runtimeSavedApp()))

	applied, err := rt.Apply(t.Context())

	require.NoError(t, err)
	assert.True(t, applied.SignInRemoved)
	require.NotNil(t, applied.Revoked)
	assert.True(t, *applied.Revoked)
	assert.Equal(t, []string{"/applications/c1/grant"}, asked(), "revoked as the old client")
	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, linked)
	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Empty(t, rows)
}

func TestGitHubAppRuntime_ARefusedRevocationStillForgetsAndSaysSo(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	urls, _ := revokeServer(t, http.StatusForbidden)
	rt, _ := newRuntime(t, store, urls, serverIdentity)
	linkGitHub(t, store, urls.Web)
	require.NoError(t, store.SaveGitHubApp(t.Context(), runtimeSavedApp()))

	applied, err := rt.Apply(t.Context())

	require.NoError(t, err)
	assert.True(t, applied.SignInRemoved)
	require.NotNil(t, applied.Revoked)
	assert.False(t, *applied.Revoked)
	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, linked)
}

func TestGitHubAppRuntime_ChangingOnlyTheSecretsKeepsTheSignIn(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	urls, asked := revokeServer(t, http.StatusNoContent)
	app := runtimeSavedApp()
	require.NoError(t, store.SaveGitHubApp(t.Context(), app))
	rt, gh := newRuntime(t, store, urls, githubAppIdentity{ID: 2, ClientID: "c2", ClientSecret: "s2", PrivateKeyPEM: []byte("saved-key"), Slug: "saved", Source: "saved"})
	linkGitHub(t, store, urls.Web)
	app.ClientSecret, app.PrivateKeyPEM = "s2b", "new-key"
	require.NoError(t, store.SaveGitHubApp(t.Context(), app))

	applied, err := rt.Apply(t.Context())

	require.NoError(t, err)
	assert.False(t, applied.SignInRemoved)
	assert.Nil(t, applied.Revoked)
	assert.Empty(t, asked())
	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, linked)
	_, key := rt.app()
	assert.Equal(t, []byte("new-key"), key)
	assert.True(t, gh.Configured())
}

func TestGitHubAppRuntime_RemovingTheSavedAppFallsBackToTheServersAtOnce(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	urls, _ := revokeServer(t, http.StatusNoContent)
	require.NoError(t, store.SaveGitHubApp(t.Context(), runtimeSavedApp()))
	rt, gh := newRuntime(t, store, urls, githubAppIdentity{ID: 2, ClientID: "c2", ClientSecret: "s2", PrivateKeyPEM: []byte("saved-key"), Source: "saved"})
	require.NoError(t, store.DeleteGitHubApp(t.Context()))

	applied, err := rt.Apply(t.Context())

	require.NoError(t, err)
	assert.False(t, applied.SignInRemoved, "no sign-in was linked, so none was removed")
	id, key := rt.app()
	assert.Equal(t, int64(1), id)
	assert.Equal(t, []byte("server-key"), key)
	assert.Equal(t, "server", rt.Current().Source)
	assert.True(t, gh.Configured())
}

var _ api.GitHubAppRuntime = (*githubAppRuntime)(nil)

func TestGitHubAppRuntime_RemoveRevokesThenDeletesTheAppAndItsGrants(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	urls, asked := revokeServer(t, http.StatusNoContent)
	require.NoError(t, store.SaveGitHubApp(t.Context(), runtimeSavedApp()))
	rt, _ := newRuntime(t, store, urls, githubAppIdentity{ID: 2, ClientID: "c2", ClientSecret: "s2", PrivateKeyPEM: []byte("saved-key"), Source: "saved"})
	linkGitHub(t, store, urls.Web)

	applied, err := rt.Remove(t.Context())

	require.NoError(t, err)
	assert.True(t, applied.SignInRemoved)
	require.NotNil(t, applied.Revoked)
	assert.True(t, *applied.Revoked)
	assert.Equal(t, []string{"/applications/c2/grant"}, asked(), "revoked as the app being removed")
	_, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, found)
	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, linked)
	assert.Equal(t, "server", rt.Current().Source)
}

func TestGitHubAppRuntime_RemoveWithTheServersOwnIDKeepsTheSignIn(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	urls, asked := revokeServer(t, http.StatusNoContent)
	saved := runtimeSavedApp()
	saved.ID = serverIdentity.ID
	require.NoError(t, store.SaveGitHubApp(t.Context(), saved))
	rt, _ := newRuntime(t, store, urls, githubAppIdentity{ID: serverIdentity.ID, ClientID: "c2", ClientSecret: "s2", Source: "saved"})
	linkGitHub(t, store, urls.Web)

	applied, err := rt.Remove(t.Context())

	require.NoError(t, err)
	assert.False(t, applied.SignInRemoved)
	assert.Nil(t, applied.Revoked)
	assert.Empty(t, asked())
	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, linked)
	_, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, found)
}

// With no App in use there is no client to revoke as: the sign-in is removed
// and revoked stays null, not false.
func TestGitHubAppRuntime_ASignInWithNoAppInUseIsRemovedWithoutARevocation(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	urls, asked := revokeServer(t, http.StatusNoContent)
	rt, _ := newRuntime(t, store, urls, githubAppIdentity{})
	linkGitHub(t, store, urls.Web)
	require.NoError(t, store.SaveGitHubApp(t.Context(), runtimeSavedApp()))

	applied, err := rt.Apply(t.Context())

	require.NoError(t, err)
	assert.True(t, applied.SignInRemoved, "what was removed, not whether an app was in use")
	assert.Nil(t, applied.Revoked)
	assert.Empty(t, asked())
	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, linked)
}

// An App saved but unreadable stands in as the server's: its sign-in is still
// the saved App's, so removing it forgets that sign-in although the IDs match.
func TestGitHubAppRuntime_RemovingAnUnreadableSavedAppForgetsItsSignIn(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	urls, _ := revokeServer(t, http.StatusNoContent)
	start := serverIdentity
	start.Source, start.SavedUnreadable = "server", true
	rt, _ := newRuntime(t, store, urls, start)
	linkGitHub(t, store, urls.Web)

	applied, err := rt.Remove(t.Context())

	require.NoError(t, err)
	assert.True(t, applied.SignInRemoved)
	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, linked)
	assert.False(t, rt.identity().SavedUnreadable)
}

type failingForget struct{ *settings.Store }

func (failingForget) DeleteGitHubAppAndGrants(context.Context, int64) error {
	return errors.New("disk full")
}

func (failingForget) ForgetGitHubAppGrants(context.Context, int64) error {
	return errors.New("disk full")
}

// A store that fails after the revocation changes nothing in the running board,
// and the same request can be made again.
func TestGitHubAppRuntime_AStoreFailureAfterTheRevocationLeavesTheAppInUse(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	urls, _ := revokeServer(t, http.StatusNoContent)
	require.NoError(t, store.SaveGitHubApp(t.Context(), runtimeSavedApp()))
	gh := oauth.NewGitHubAt(t.Context(), "c2", "s2", "https://dash.example.com/cb", store, urls)
	rt := newGitHubAppRuntime(failingForget{store}, serverIdentity, githubAppIdentity{ID: 2, ClientID: "c2", ClientSecret: "s2", PrivateKeyPEM: []byte("saved-key"), Source: "saved"}, gh)
	linkGitHub(t, store, urls.Web)

	_, err := rt.Remove(t.Context())

	require.Error(t, err)
	assert.NotContains(t, err.Error(), "s2")
	assert.Equal(t, int64(2), rt.identity().ID, "still the saved app")
	_, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.True(t, found, "the app is still saved")

	retry, _ := newRuntime(t, store, urls, rt.identity())
	_, err = retry.Remove(t.Context())
	require.NoError(t, err)
}

func TestGitHubAppRuntime_ALiveChangeRecordsTheNewApp_SoTheNextStartFindsNothingToForget(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	urls, _ := revokeServer(t, http.StatusNoContent)
	rt, _ := newRuntime(t, store, urls, serverIdentity)
	linkGitHub(t, store, urls.Web)
	require.NoError(t, store.SaveGitHubApp(t.Context(), runtimeSavedApp()))

	_, err := rt.Apply(t.Context())
	require.NoError(t, err)

	result, err := store.ReconcileGitHubApp(t.Context(), 2)
	require.NoError(t, err)
	assert.Equal(t, settings.GitHubAppReconcile{}, result)
}

func TestGitHubAppRuntime_CurrentCarriesTheServersKeyForTheNameLookup(t *testing.T) {
	t.Parallel()

	rt := &githubAppRuntime{server: serverIdentity}

	got := rt.Current()

	assert.Equal(t, "server-key", got.Server.PrivateKeyPEM)
	assert.EqualValues(t, 1, got.Server.ID)
}

func TestGitHubAppRuntime_OwnBotSlugFollowsTheAppInUse(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	rt, _ := newRuntime(t, store, oauth.GitHubURLs{}, githubAppIdentity{})
	slug, inUse := rt.ownBot()
	assert.Empty(t, slug)
	assert.False(t, inUse, "no app: a token user is a person, so any bot is automation")

	require.NoError(t, store.SaveGitHubApp(t.Context(), runtimeSavedApp()))
	_, err := rt.Apply(t.Context())
	require.NoError(t, err)

	slug, inUse = rt.ownBot()
	assert.Equal(t, "saved", slug, "an app saved in the UI is the one excluded")
	assert.True(t, inUse)
}

// Moving the server's App into Settings (#5341): the first save of an App with
// the server App's own ID is the same App, so what it granted stays, now and at
// the next start.
func TestGitHubAppRuntime_SavingTheServersOwnAppForTheFirstTimeKeepsWhatItGranted(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	urls, asked := revokeServer(t, http.StatusNoContent)
	rt, _ := newRuntime(t, store, urls, serverIdentity)
	_, err := store.ReconcileGitHubApp(t.Context(), serverIdentity.ID)
	require.NoError(t, err)
	linkGitHub(t, store, urls.Web)
	saved := runtimeSavedApp()
	saved.ID = serverIdentity.ID
	require.NoError(t, store.SaveGitHubApp(t.Context(), saved))

	applied, err := rt.Apply(t.Context())

	require.NoError(t, err)
	assert.False(t, applied.SignInRemoved)
	assert.Nil(t, applied.Revoked)
	assert.Empty(t, asked())
	assert.Equal(t, "saved", rt.Current().Source)
	next, err := store.ReconcileGitHubApp(t.Context(), saved.ID)
	require.NoError(t, err)
	assert.False(t, next.Forgot)
	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, linked)
	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Len(t, rows, 1)
}
