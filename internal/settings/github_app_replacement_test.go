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
	require.NoError(t, store.SetGitHubAppOwnerType(t.Context(), "Organization"))
	require.NoError(t, store.SetGitHubAppReplacing(t.Context(), settings.ReplacingOldAppGone))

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
