package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func TestDropForgejoLinkWithoutClient_RemovesOnlyALinkWithNoClientID(t *testing.T) {
	t.Parallel()

	for name, tt := range map[string]struct {
		clientID string
		dropped  bool
	}{
		"made with the server's client": {"", true},
		"made with the owner's client":  {"owners-client", false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			store := newTestStore(t)
			require.NoError(t, store.SaveForgejoLink(t.Context(), settings.ForgejoLink{
				Instance: "https://git.example.com", Account: "alice", AccountID: 7, ClientID: tt.clientID,
				Token: &oauth2.Token{AccessToken: "a", RefreshToken: "r"},
			}))

			dropped, err := store.DropForgejoLinkWithoutClient(t.Context())
			require.NoError(t, err)
			assert.Equal(t, tt.dropped, dropped)

			linked, err := store.HasOAuthToken(t.Context(), "forgejo")
			require.NoError(t, err)
			assert.Equal(t, !tt.dropped, linked)

			creds, err := store.Get(t.Context())
			require.NoError(t, err)
			assert.Equal(t, "https://git.example.com", creds.ForgejoURL, "the address fills the form in again")
		})
	}
}

func TestDropForgejoLinkWithoutClient_NothingLinked(t *testing.T) {
	t.Parallel()

	dropped, err := newTestStore(t).DropForgejoLinkWithoutClient(t.Context())

	require.NoError(t, err)
	assert.False(t, dropped)
}
