package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func linkedStore(t *testing.T) *settings.Store {
	t.Helper()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", "https://github.example", 4242, "", sampleToken()))

	return store
}

func TestStore_SignInEnabled_FreshLink_IsOff(t *testing.T) {
	t.Parallel()

	on, err := linkedStore(t).SignInEnabled(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, on)
}

func TestStore_SetSignIn_TurnsItOn(t *testing.T) {
	t.Parallel()

	store := linkedStore(t)
	require.NoError(t, store.SetSignIn(t.Context(), "github", true))

	on, err := store.SignInEnabled(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, on)
}

func TestStore_SetSignIn_TurnsItOffAgain(t *testing.T) {
	t.Parallel()

	store := linkedStore(t)
	withPasskey(store, true, nil)
	require.NoError(t, store.SetSignIn(t.Context(), "github", true))
	require.NoError(t, store.SetSignIn(t.Context(), "github", false))

	on, err := store.SignInEnabled(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, on)
}

func TestStore_SetSignIn_NeverLinked_IsNotFound(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	require.ErrorIs(t, store.SetSignIn(t.Context(), "github", true), settings.ErrNotFound)
}

func TestStore_SetSignIn_LinkWithNoRecordedAccount_IsRefused(t *testing.T) {
	t.Parallel()

	store := sealOldBlob(t)

	require.ErrorIs(t, store.SetSignIn(t.Context(), "github", true), settings.ErrAccountNotRecorded)
}

func TestStore_SignInEnabled_SurvivesATokenRefresh(t *testing.T) {
	t.Parallel()

	store := linkedStore(t)
	require.NoError(t, store.SetSignIn(t.Context(), "github", true))
	require.NoError(t, store.SaveOAuthToken(t.Context(), "github", "https://github.example", sampleToken()))

	on, err := store.SignInEnabled(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, on)
}

func TestStore_SignInEnabled_ANewLinkStartsOff(t *testing.T) {
	t.Parallel()

	store := linkedStore(t)
	withPasskey(store, true, nil)
	require.NoError(t, store.SetSignIn(t.Context(), "github", true))
	require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", "https://github.example", 9999, "", sampleToken()))

	on, err := store.SignInEnabled(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, on, "a different account must not inherit the opt-in")
}

func TestStore_SignInEnabled_NeverLinked_IsOff(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	on, err := store.SignInEnabled(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, on)
}
