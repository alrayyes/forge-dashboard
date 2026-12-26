package oauth_test

import (
	"context"
	"net/url"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

const (
	scopedInstance = "https://git.example.com"
	fourScopes     = forgejoScopes + " read:notification"
)

func scopeAsked(t *testing.T, authorizeURL string) string {
	t.Helper()

	u, err := url.Parse(authorizeURL)
	require.NoError(t, err)

	return u.Query().Get("scope")
}

func TestForgejo_Scopes_FollowWhatIsRemembered(t *testing.T) {
	t.Parallel()

	for name, tt := range map[string]struct {
		remembered, turnOn bool
		want               string
	}{
		"nothing remembered":        {false, false, forgejoScopes},
		"granted before":            {true, false, fourScopes},
		"turning it on in this one": {false, true, fourScopes},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			clients := &memoryClients{id: "client-id", wants: tt.remembered}
			linked := &memoryTokens{instance: scopedInstance, token: &oauth2.Token{RefreshToken: "r"}}
			conn := newPublicConn(t, linked, clients)

			connect, err := conn.BeginPublic(t.Context(), scopedInstance, "client-id", oauth.ReturnSetup, tt.turnOn)
			require.NoError(t, err)
			assert.Equal(t, tt.want, scopeAsked(t, connect))

			// Sign in with Forgejo and the held setup take no turn-on: only what
			// is remembered.
			want := forgejoScopes
			if tt.remembered {
				want = fourScopes
			}

			login, _, err := conn.BeginLogin(t.Context(), scopedInstance, "198.51.100.1", "")
			require.NoError(t, err)
			assert.Equal(t, want, scopeAsked(t, login))

			held, _, err := conn.BeginHeld(t.Context(), scopedInstance, "client-id", oauth.ReturnSetup)
			require.NoError(t, err)
			assert.Equal(t, want, scopeAsked(t, held))
		})
	}
}

func TestForgejo_FinishWith_SaysWhetherTheScopeWasAskedFor(t *testing.T) {
	t.Parallel()

	for _, turnOn := range []bool{false, true} {
		forge := newFakeForgejo(t)
		forge.publicClient = "owner-client"
		conn := newPublicConn(t, &memoryTokens{}, &memoryClients{})

		raw, err := conn.BeginPublic(t.Context(), forge.server.URL, "owner-client", oauth.ReturnSetup, turnOn)
		require.NoError(t, err)
		u, err := url.Parse(raw)
		require.NoError(t, err)
		forge.setChallenge(u.Query().Get("code_challenge"))

		var got oauth.Link
		_, _, err = conn.FinishWith(t.Context(), u.Query().Get("state"), goodCode, func(_ context.Context, link oauth.Link) error {
			got = link

			return nil
		})
		require.NoError(t, err)

		assert.Equal(t, turnOn, got.Notifications)
	}
}
