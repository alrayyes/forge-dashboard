package settings_test

import (
	"encoding/json"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_SaveOAuthAccount_RecordsTheIdWithTheLink(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", "https://github.example", 4242, "", sampleToken()))

	instance, id, err := store.LinkedAccount(t.Context(), "github")
	require.NoError(t, err)
	assert.Equal(t, "https://github.example", instance)
	assert.Equal(t, int64(4242), id)

	_, got, err := store.OAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.Equal(t, "refresh-secret-1", got.RefreshToken, "the token is stored as before")
}

func TestStore_LinkedAccount_NeverLinked_IsNotFound(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	_, _, err := store.LinkedAccount(t.Context(), "github")
	require.ErrorIs(t, err, settings.ErrNotFound)
}

func TestStore_SaveOAuthToken_KeepsTheRecordedId(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", "https://github.example", 4242, "", sampleToken()))

	rotated := sampleToken()
	rotated.RefreshToken = "refresh-secret-2"
	require.NoError(t, store.SaveOAuthToken(t.Context(), "github", "https://github.example", rotated))

	_, id, err := store.LinkedAccount(t.Context(), "github")
	require.NoError(t, err)
	assert.Equal(t, int64(4242), id, "a refresh must not forget whose link it is")
}

// sealOldBlob writes a link the way it was stored before the id existed.
func sealOldBlob(t *testing.T) *settings.Store {
	t.Helper()

	db := openMigratedDB(t)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)

	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))

	raw, err := json.Marshal(map[string]any{"instance": "https://github.example", "token": sampleToken()})
	require.NoError(t, err)

	sealed, err := cipher.EncryptBound(string(raw), "oauth_tokens:github")
	require.NoError(t, err)

	_, err = db.ExecContext(t.Context(),
		`INSERT INTO oauth_tokens (forge, token, updated_at) VALUES ('github', ?, CURRENT_TIMESTAMP)`, sealed)
	require.NoError(t, err)

	return store
}

func TestStore_LinkedAccount_AnOldLinkDecodesWithIdZero(t *testing.T) {
	t.Parallel()

	store := sealOldBlob(t)

	instance, id, err := store.LinkedAccount(t.Context(), "github")
	require.NoError(t, err)
	assert.Equal(t, "https://github.example", instance)
	assert.Zero(t, id)

	_, got, err := store.OAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.Equal(t, "access-secret-1", got.AccessToken)
}

func TestStore_RecordOAuthAccount(t *testing.T) {
	t.Parallel()

	t.Run("fills an old link and keeps its token", func(t *testing.T) {
		t.Parallel()

		store := sealOldBlob(t)
		require.NoError(t, store.RecordOAuthAccount(t.Context(), "github", "https://github.example", 77, ""))

		_, id, err := store.LinkedAccount(t.Context(), "github")
		require.NoError(t, err)
		assert.Equal(t, int64(77), id)

		_, got, err := store.OAuthToken(t.Context(), "github")
		require.NoError(t, err)
		assert.Equal(t, "refresh-secret-1", got.RefreshToken)
	})

	t.Run("never replaces an id already recorded", func(t *testing.T) {
		t.Parallel()

		store, _ := newTokenStore(t)
		require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", "https://github.example", 4242, "", sampleToken()))
		require.NoError(t, store.RecordOAuthAccount(t.Context(), "github", "https://github.example", 77, ""))

		_, id, err := store.LinkedAccount(t.Context(), "github")
		require.NoError(t, err)
		assert.Equal(t, int64(4242), id)
	})

	t.Run("ignores a link that moved to another instance", func(t *testing.T) {
		t.Parallel()

		store := sealOldBlob(t)
		require.NoError(t, store.RecordOAuthAccount(t.Context(), "github", "https://elsewhere.example", 77, ""))

		_, id, err := store.LinkedAccount(t.Context(), "github")
		require.NoError(t, err)
		assert.Zero(t, id)
	})

	t.Run("creates no link", func(t *testing.T) {
		t.Parallel()

		store, _ := newTokenStore(t)
		require.NoError(t, store.RecordOAuthAccount(t.Context(), "github", "https://github.example", 77, ""))

		linked, err := store.HasOAuthToken(t.Context(), "github")
		require.NoError(t, err)
		assert.False(t, linked)
	})
}

const avatarURL = "https://avatars.githubusercontent.com/u/4242?v=4"

func TestStore_LinkedAvatar(t *testing.T) {
	t.Parallel()

	const instance = "https://github.example"

	t.Run("is recorded with a new link and kept by a refresh", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)
		require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", instance, 4242, avatarURL, sampleToken()))
		require.NoError(t, store.SaveOAuthToken(t.Context(), "github", instance, sampleToken()))

		got, err := store.LinkedAvatar(t.Context(), "github")

		require.NoError(t, err)
		assert.Equal(t, avatarURL, got)
	})

	t.Run("is filled into a link that has its id and no address", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)
		require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", instance, 4242, "", sampleToken()))
		require.NoError(t, store.RecordOAuthAccount(t.Context(), "github", instance, 4242, avatarURL))

		got, err := store.LinkedAvatar(t.Context(), "github")

		require.NoError(t, err)
		assert.Equal(t, avatarURL, got)
	})

	t.Run("is not taken from another account", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)
		require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", instance, 4242, "", sampleToken()))
		require.NoError(t, store.RecordOAuthAccount(t.Context(), "github", instance, 77, avatarURL))

		got, err := store.LinkedAvatar(t.Context(), "github")

		require.NoError(t, err)
		assert.Empty(t, got)
	})

	t.Run("goes with the link", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)
		require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", instance, 4242, avatarURL, sampleToken()))
		require.NoError(t, store.DisconnectForge(t.Context(), "github"))

		_, err := store.LinkedAvatar(t.Context(), "github")

		require.ErrorIs(t, err, settings.ErrNotFound)
	})
}
