package api_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

// refreshWith leaves the stored pair expired, with a refresh token the
// instance no longer knows, and asks for a token the way a refresh does.
func (c *connFixture) refreshWith(t *testing.T) {
	t.Helper()

	require.NoError(t, c.store.SaveOAuthToken(t.Context(), "forgejo", c.forge.server.URL, &oauth2.Token{
		AccessToken: "stale", RefreshToken: "revoked", Expiry: time.Now().Add(-time.Minute),
	}))
	bearer, ok := c.conn.Bearer(t.Context(), c.forge.server.URL)
	require.True(t, ok)
	_, err := bearer()
	require.Error(t, err)
}

func TestSettings_ForgejoOAuthNeedsSignIn(t *testing.T) {
	t.Parallel()

	t.Run("a working link does not need one", func(t *testing.T) {
		t.Parallel()

		c := newConnFixture(t, true)
		c.connect(t)

		assert.False(t, getSettings(t, c.srv.URL, c.cookie).ForgejoOAuthNeedsSignIn)
	})

	t.Run("a link whose refresh the forge rejected does, and is still connected", func(t *testing.T) {
		t.Parallel()

		c := newConnFixture(t, true)
		c.connect(t)
		c.refreshWith(t)

		got := getSettings(t, c.srv.URL, c.cookie)
		assert.True(t, got.ForgejoOAuthNeedsSignIn)
		assert.True(t, got.ForgejoOAuthConnected)
	})

	t.Run("a forge that can't be reached does not", func(t *testing.T) {
		t.Parallel()

		c := newConnFixture(t, true)
		c.connect(t)
		c.forge.server.Close()
		c.refreshWith(t)

		assert.False(t, getSettings(t, c.srv.URL, c.cookie).ForgejoOAuthNeedsSignIn)
	})

	t.Run("signing in again clears it", func(t *testing.T) {
		t.Parallel()

		c := newConnFixture(t, true)
		c.connect(t)
		c.refreshWith(t)
		c.connect(t)

		assert.False(t, getSettings(t, c.srv.URL, c.cookie).ForgejoOAuthNeedsSignIn)
	})

	t.Run("disconnecting clears it", func(t *testing.T) {
		t.Parallel()

		c := newConnFixture(t, true)
		c.connect(t)
		c.refreshWith(t)
		c.disconnect(t)

		assert.False(t, getSettings(t, c.srv.URL, c.cookie).ForgejoOAuthNeedsSignIn)
	})
}

func TestSettings_GitHubOAuthNeedsSignIn(t *testing.T) {
	t.Parallel()

	t.Run("a link marked as rejected says so, and is still connected", func(t *testing.T) {
		t.Parallel()

		c := newGHConnFixture(t, true)
		c.connect(t)
		require.NoError(t, c.store.MarkOAuthNeedsSignIn(t.Context(), "github"))

		got := getSettings(t, c.srv.URL, c.cookie)
		assert.True(t, got.GitHubOAuthNeedsSignIn)
		assert.True(t, got.GitHubOAuthConnected)
	})

	t.Run("it does not touch Forgejo's card", func(t *testing.T) {
		t.Parallel()

		c := newGHConnFixture(t, true)
		c.connect(t)
		require.NoError(t, c.store.MarkOAuthNeedsSignIn(t.Context(), "github"))

		assert.False(t, getSettings(t, c.srv.URL, c.cookie).ForgejoOAuthNeedsSignIn)
	})

	t.Run("signing in again clears it", func(t *testing.T) {
		t.Parallel()

		c := newGHConnFixture(t, true)
		c.connect(t)
		require.NoError(t, c.store.MarkOAuthNeedsSignIn(t.Context(), "github"))
		c.connect(t)

		assert.False(t, getSettings(t, c.srv.URL, c.cookie).GitHubOAuthNeedsSignIn)
	})
}
