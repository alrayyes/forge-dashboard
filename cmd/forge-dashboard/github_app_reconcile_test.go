package main

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeReconciler struct {
	calls  []int64
	forgot bool
	err    error
}

func (f *fakeReconciler) ReconcileGitHubApp(_ context.Context, id int64) (bool, error) {
	f.calls = append(f.calls, id)

	return f.forgot, f.err
}

func TestReconcileGitHubApp_PassesTheAppTheBoardRunsAs(t *testing.T) {
	t.Parallel()

	store := &fakeReconciler{forgot: true}

	require.NoError(t, reconcileGitHubApp(t.Context(), store, githubAppIdentity{ID: 7, Source: "server"}))

	assert.Equal(t, []int64{7}, store.calls)
}

func TestReconcileGitHubApp_ASavedAppThatCannotBeOpenedChangesNothing(t *testing.T) {
	t.Parallel()

	store := &fakeReconciler{forgot: true}

	require.NoError(t, reconcileGitHubApp(t.Context(), store, githubAppIdentity{ID: 7, SavedUnreadable: true}))

	assert.Empty(t, store.calls, "a key that is missing for now must not cost the sign-in")
}

func TestReconcileGitHubApp_AFailureStopsTheStartWithoutDetail(t *testing.T) {
	t.Parallel()

	store := &fakeReconciler{err: errors.New("disk full")}

	err := reconcileGitHubApp(t.Context(), store, githubAppIdentity{ID: 7})

	require.Error(t, err)
	assert.ErrorContains(t, err, "disk full")
}
