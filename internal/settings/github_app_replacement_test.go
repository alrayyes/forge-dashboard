package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_GitHubAppReplacement_IsKeptUntilAnotherAppIsSaved(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)
	app := settings.GitHubApp{ID: 7, ClientID: "Iv1.x", ClientSecret: "s", PrivateKeyPEM: "k"}
	require.NoError(t, store.SaveGitHubApp(t.Context(), app))
	require.NoError(t, store.SetGitHubAppOwnerType(t.Context(), app.ID, "Organization"))
	require.NoError(t, store.SetGitHubAppReplacing(t.Context(), app.ID, settings.ReplacingOldAppGone))

	during, _, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	require.NoError(t, store.SaveGitHubApp(t.Context(), app))
	after, _, err := store.GitHubApp(t.Context())
	require.NoError(t, err)

	assert.Equal(t, settings.ReplacingOldAppGone, during.Replacing)
	assert.Equal(t, "Organization", during.OwnerType)
	assert.Equal(t, settings.ReplacingNothing, after.Replacing)
	assert.Empty(t, after.OwnerType)
}

func TestStore_GitHubAppReplacement_IsNotRecordedOnAnotherApp(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)
	app := settings.GitHubApp{ID: 8, ClientID: "Iv1.y", ClientSecret: "s", PrivateKeyPEM: "k"}
	require.NoError(t, store.SaveGitHubApp(t.Context(), app))

	// The check was about App 7, and 8 was saved while GitHub was answering.
	err := store.SetGitHubAppReplacing(t.Context(), 7, settings.ReplacingOldAppGone)
	require.NoError(t, store.SetGitHubAppOwnerType(t.Context(), 7, "Organization"))
	got, _, readErr := store.GitHubApp(t.Context())
	require.NoError(t, readErr)

	require.ErrorIs(t, err, settings.ErrGitHubAppChanged)
	assert.Equal(t, settings.ReplacingNothing, got.Replacing)
	assert.Empty(t, got.OwnerType)
}
