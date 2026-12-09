package settings_test

import (
	"database/sql"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
	_ "modernc.org/sqlite"
)

func newTokenStore(t *testing.T) (*settings.Store, *sql.DB) {
	t.Helper()

	db := openMigratedDB(t)

	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)

	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))

	return store, db
}

func sampleToken() *oauth2.Token {
	return &oauth2.Token{
		AccessToken:  "access-secret-1",
		RefreshToken: "refresh-secret-1",
		TokenType:    "bearer",
		Expiry:       time.Date(2026, 11, 14, 13, 0, 0, 0, time.UTC),
	}
}

func TestStore_OAuthToken_RoundTrips(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))

	instance, got, err := store.OAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)

	t.Run("instance", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "https://forge.example", instance)
	})

	t.Run("access token", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "access-secret-1", got.AccessToken)
	})

	t.Run("refresh token", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "refresh-secret-1", got.RefreshToken)
	})

	t.Run("expiry", func(t *testing.T) {
		t.Parallel()
		assert.True(t, sampleToken().Expiry.Equal(got.Expiry))
	})
}

func TestStore_OAuthToken_NeverLinked_IsNotFound(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	_, _, err := store.OAuthToken(t.Context(), "github")

	require.ErrorIs(t, err, settings.ErrNotFound)
}

func TestStore_OAuthToken_KeepsEachForgeApart(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))

	_, _, err := store.OAuthToken(t.Context(), "github")

	require.ErrorIs(t, err, settings.ErrNotFound)
}

func TestStore_OAuthToken_SavingAgainReplacesThePair(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveOAuthToken(t.Context(), "github", "https://github.example", sampleToken()))

	rotated := sampleToken()
	rotated.AccessToken, rotated.RefreshToken = "access-secret-2", "refresh-secret-2"
	require.NoError(t, store.SaveOAuthToken(t.Context(), "github", "https://github.example", rotated))

	_, got, err := store.OAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.Equal(t, "refresh-secret-2", got.RefreshToken)
}

func TestStore_OAuthToken_IsEncryptedAtRest(t *testing.T) {
	t.Parallel()

	store, db := newTokenStore(t)
	require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))

	var stored string
	require.NoError(t, db.QueryRowContext(t.Context(),
		`SELECT token FROM oauth_tokens WHERE forge = 'forgejo'`).Scan(&stored))

	for _, secret := range []string{"access-secret-1", "refresh-secret-1"} {
		t.Run(secret, func(t *testing.T) {
			t.Parallel()
			assert.NotContains(t, stored, secret)
		})
	}
}

func TestStore_DeleteOAuthToken_UnlinksTheForge(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))
	require.NoError(t, store.DeleteOAuthToken(t.Context(), "forgejo"))

	_, _, err := store.OAuthToken(t.Context(), "forgejo")

	require.ErrorIs(t, err, settings.ErrNotFound)
}

func TestStore_HasOAuthToken_FollowsSaveAndDelete(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	has, err := store.HasOAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.False(t, has)

	require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))
	has, err = store.HasOAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.True(t, has)

	other, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, other, "one forge's pair says nothing about another's")

	require.NoError(t, store.DeleteOAuthToken(t.Context(), "forgejo"))
	has, err = store.HasOAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.False(t, has)
}

// A sealed pair copied onto another forge's row must not open: the blob is
// bound to the forge it was saved for.
func TestStore_OAuthToken_ARowMovedToAnotherForgeDoesNotOpen(t *testing.T) {
	t.Parallel()

	store, db := newTokenStore(t)
	require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))
	_, err := db.ExecContext(t.Context(), `UPDATE oauth_tokens SET forge = 'github' WHERE forge = 'forgejo'`)
	require.NoError(t, err)

	_, _, err = store.OAuthToken(t.Context(), "github")

	require.Error(t, err)
	assert.NotErrorIs(t, err, settings.ErrNotFound)
}

func TestStore_OAuthNeedsSignIn(t *testing.T) {
	t.Parallel()

	t.Run("a freshly linked forge does not", func(t *testing.T) {
		t.Parallel()

		store, _ := newTokenStore(t)
		require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))

		got, err := store.OAuthNeedsSignIn(t.Context(), "forgejo")
		require.NoError(t, err)
		assert.False(t, got)
	})

	t.Run("a link marked as rejected does", func(t *testing.T) {
		t.Parallel()

		store, _ := newTokenStore(t)
		require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))
		require.NoError(t, store.MarkOAuthNeedsSignIn(t.Context(), "forgejo"))

		got, err := store.OAuthNeedsSignIn(t.Context(), "forgejo")
		require.NoError(t, err)
		assert.True(t, got)
	})

	t.Run("marking one forge leaves the other alone", func(t *testing.T) {
		t.Parallel()

		store, _ := newTokenStore(t)
		require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))
		require.NoError(t, store.SaveOAuthToken(t.Context(), "github", "https://github.com", sampleToken()))
		require.NoError(t, store.MarkOAuthNeedsSignIn(t.Context(), "forgejo"))

		got, err := store.OAuthNeedsSignIn(t.Context(), "github")
		require.NoError(t, err)
		assert.False(t, got)
	})

	t.Run("saving a new pair clears it", func(t *testing.T) {
		t.Parallel()

		store, _ := newTokenStore(t)
		require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))
		require.NoError(t, store.MarkOAuthNeedsSignIn(t.Context(), "forgejo"))
		require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))

		got, err := store.OAuthNeedsSignIn(t.Context(), "forgejo")
		require.NoError(t, err)
		assert.False(t, got)
	})

	t.Run("a forge that is not linked does not, and marking it makes no link", func(t *testing.T) {
		t.Parallel()

		store, _ := newTokenStore(t)
		require.NoError(t, store.MarkOAuthNeedsSignIn(t.Context(), "forgejo"))

		got, err := store.HasOAuthToken(t.Context(), "forgejo")
		require.NoError(t, err)
		assert.False(t, got)
	})

	t.Run("a database from before the column reads as not needed", func(t *testing.T) {
		t.Parallel()

		store, db := newTokenStore(t)
		require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://forge.example", sampleToken()))
		_, err := db.ExecContext(t.Context(), `ALTER TABLE oauth_tokens DROP COLUMN needs_sign_in`)
		require.NoError(t, err)

		require.NoError(t, store.Init(t.Context()), "the first start after the upgrade adds the column")
		require.NoError(t, store.Init(t.Context()), "and a second start leaves it alone")

		got, err := store.OAuthNeedsSignIn(t.Context(), "forgejo")
		require.NoError(t, err)
		assert.False(t, got)
	})
}
