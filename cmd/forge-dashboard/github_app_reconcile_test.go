package main

import (
	"context"
	"errors"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeReconciler struct {
	calls  []int64
	result settings.GitHubAppReconcile
	err    error
}

func (f *fakeReconciler) ReconcileGitHubApp(_ context.Context, id int64) (settings.GitHubAppReconcile, error) {
	f.calls = append(f.calls, id)

	return f.result, f.err
}

func TestReconcileGitHubApp_PassesTheAppTheBoardRunsAs(t *testing.T) {
	t.Parallel()

	store := &fakeReconciler{result: settings.GitHubAppReconcile{Forgot: true}}

	require.NoError(t, reconcileGitHubApp(t.Context(), store, githubAppIdentity{ID: 7, Source: "server"}))

	assert.Equal(t, []int64{7}, store.calls)
}

func TestReconcileGitHubApp_ASavedAppThatCannotBeOpenedChangesNothing(t *testing.T) {
	t.Parallel()

	store := &fakeReconciler{result: settings.GitHubAppReconcile{Forgot: true}}

	require.NoError(t, reconcileGitHubApp(t.Context(), store, githubAppIdentity{ID: 7, SavedUnreadable: true}))

	assert.Empty(t, store.calls, "a key that is missing for now must not cost the sign-in")
}

func TestReconcileGitHubApp_AFailureStopsTheStartAndKeepsTheCause(t *testing.T) {
	t.Parallel()

	store := &fakeReconciler{err: errors.New("disk full")}

	err := reconcileGitHubApp(t.Context(), store, githubAppIdentity{ID: 7})

	require.Error(t, err)
	assert.ErrorContains(t, err, "disk full")
}

func TestReconcileGitHubApp_AForgottenSignInIsLoggedAsNotRevoked(t *testing.T) {
	logged := captureLog(t)
	store := &fakeReconciler{result: settings.GitHubAppReconcile{Forgot: true}}

	require.NoError(t, reconcileGitHubApp(t.Context(), store, githubAppIdentity{ID: 7, ClientSecret: "SECRET-VALUE"}))

	assert.Contains(t, logged.String(), "the old grant was not revoked")
	assert.NotContains(t, logged.String(), "SECRET-VALUE")
}

func TestReconcileGitHubApp_ASignInKeptUnchecked_IsLoggedWithoutSecrets(t *testing.T) {
	logged := captureLog(t)
	store := &fakeReconciler{result: settings.GitHubAppReconcile{Unchecked: true}}

	require.NoError(t, reconcileGitHubApp(t.Context(), store, githubAppIdentity{ID: 7, ClientSecret: "SECRET-VALUE"}))

	assert.Contains(t, logged.String(), "could not be checked against the App now in use and was kept")
	assert.NotContains(t, logged.String(), "not revoked", "nothing was forgotten")
	assert.NotContains(t, logged.String(), "SECRET-VALUE")
}

func TestReconcileGitHubApp_WhenNothingHappened_LogsNothing(t *testing.T) {
	logged := captureLog(t)

	require.NoError(t, reconcileGitHubApp(t.Context(), &fakeReconciler{}, githubAppIdentity{ID: 7}))

	assert.Empty(t, logged.String())
}

type fakeStartStore struct {
	fakeAppStore
	fakeReconciler
}

func TestStartGitHubApp_ReconcilesAgainstTheAppItLoaded(t *testing.T) {
	t.Parallel()

	store := &fakeStartStore{app: settings.GitHubApp{ID: 42}, found: true}

	got, err := startGitHubApp(t.Context(), store, githubAppIdentity{ID: 7})

	require.NoError(t, err)
	assert.Equal(t, int64(42), got.ID, "the saved app wins over the server's")
	assert.Equal(t, []int64{42}, store.calls, "the start reconciles against the app it loaded, not the server's")
}

func TestStartGitHubApp_ALoadFailureReconcilesNothing(t *testing.T) {
	t.Parallel()

	store := &fakeStartStore{fakeAppStore: fakeAppStore{err: errors.New("disk full")}}

	_, err := startGitHubApp(t.Context(), store, githubAppIdentity{ID: 7})

	require.Error(t, err)
	assert.Empty(t, store.calls)
}
