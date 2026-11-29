package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func TestStore_OAuthClientID_RoundTripsAndForgets(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	id, err := store.OAuthClientID(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.Empty(t, id, "nothing saved yet")

	for _, clientID := range []string{"client-1", "client-2"} {
		require.NoError(t, store.SaveOAuthLink(t.Context(), settings.OAuthLink{
			Forge: "forgejo", Instance: "https://git.example.com", ClientID: clientID,
			Token: &oauth2.Token{AccessToken: "access"},
		}, settings.Credentials{}))
	}

	id, err = store.OAuthClientID(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.Equal(t, "client-2", id)

	require.NoError(t, store.DeleteOAuthClientID(t.Context(), "forgejo"))

	id, err = store.OAuthClientID(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.Empty(t, id)
}
