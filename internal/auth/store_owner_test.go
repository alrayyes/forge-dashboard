package auth_test

import (
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newTestStoreAndDB(t *testing.T) (*auth.Store, *sql.DB) {
	t.Helper()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "auth.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	store := auth.NewStore(db)
	require.NoError(t, store.Init(t.Context()))

	return store, db
}

func testCredential(id string) webauthn.Credential {
	return webauthn.Credential{ID: []byte(id), PublicKey: []byte("pk")}
}

// passkeylessOwner registers an owner and then takes every passkey away, the
// state removing the last one will leave behind.
func passkeylessOwner(t *testing.T) (*auth.Store, *sql.DB, *auth.User) {
	t.Helper()
	store, db := newTestStoreAndDB(t)
	u, err := store.ClaimUnregisteredUser(t.Context(), "owner", "Owner", time.Time{})
	require.NoError(t, err)
	require.NoError(t, store.AddFirstCredential(t.Context(), u.ID, testCredential("first"), ""))
	removeAllPasskeys(t, db)

	return store, db, u
}

func removeAllPasskeys(t *testing.T, db *sql.DB) {
	t.Helper()
	_, err := db.ExecContext(t.Context(), `UPDATE users SET credentials_json = '[]'`)
	require.NoError(t, err)
}

func assertOwner(t *testing.T, store *auth.Store, want bool) {
	t.Helper()
	got, err := store.HasOwner(t.Context())
	require.NoError(t, err)
	assert.Equal(t, want, got)
}

func TestStore_HasOwner_NobodyFinishedRegistering_False(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	_, err := store.CreateUser(t.Context(), "owner", "Owner")
	require.NoError(t, err)

	assertOwner(t, store, false)
}

func TestStore_HasOwner_OwnerWithoutAPasskey_True(t *testing.T) {
	t.Parallel()
	store, _, _ := passkeylessOwner(t)

	assertOwner(t, store, true)
}

func TestStore_Init_DatabaseFromBeforeTheClaim_KeepsTheOwner(t *testing.T) {
	t.Parallel()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "old.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	_, err = db.ExecContext(t.Context(), `CREATE TABLE users (
		id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
		credentials_json TEXT NOT NULL DEFAULT '[]', created_at TIMESTAMP NOT NULL);
		INSERT INTO users VALUES ('aWQ', 'owner', 'Owner', '[{"id":"aWQ="}]', '2026-01-01 00:00:00')`)
	require.NoError(t, err)
	store := auth.NewStore(db)

	require.NoError(t, store.Init(t.Context()))
	require.NoError(t, store.Init(t.Context()), "a second start must not add the column twice")
	removeAllPasskeys(t, db)

	assertOwner(t, store, true)
}

func TestStore_ResetPasskeys_GivesUpTheClaim(t *testing.T) {
	t.Parallel()
	store, _, _ := passkeylessOwner(t)

	_, err := store.ResetPasskeys(t.Context(), false)
	require.NoError(t, err)

	assertOwner(t, store, false)
}

func TestStore_ClaimUnregisteredUser_RefusesAnOwnerWithoutAPasskey(t *testing.T) {
	t.Parallel()
	for _, username := range []string{"owner", "intruder"} {
		t.Run(username, func(t *testing.T) {
			t.Parallel()
			store, _, _ := passkeylessOwner(t)

			_, err := store.ClaimUnregisteredUser(t.Context(), username, "Intruder", time.Now().Add(time.Hour))

			require.ErrorIs(t, err, auth.ErrRegistrationClosed)
			got, err := store.Owner(t.Context())
			require.NoError(t, err)
			assert.Equal(t, "Owner", got.DisplayName)
		})
	}
}

// A ceremony begun before the owner existed must not take the board over, nor
// delete the passkey-less owner as an abandoned attempt.
func TestStore_AddFirstCredential_RefusedForAnOwnerWithoutAPasskey(t *testing.T) {
	t.Parallel()
	store, _, owner := passkeylessOwner(t)
	pending, err := store.CreateUser(t.Context(), "late", "Late")
	require.NoError(t, err)

	for _, id := range [][]byte{pending.ID, owner.ID} {
		err := store.AddFirstCredential(t.Context(), id, testCredential("intruder"), "")
		require.ErrorIs(t, err, auth.ErrRegistrationClosed)
	}

	got, err := store.Owner(t.Context())
	require.NoError(t, err)
	assert.Equal(t, owner.ID, got.ID)
	assert.Empty(t, got.Credentials)
}

func TestStore_Owner_PrefersTheClaimedRowOverAnOlderAbandonedOne(t *testing.T) {
	t.Parallel()
	store, db, owner := passkeylessOwner(t)
	_, err := db.ExecContext(t.Context(), `INSERT INTO users (id, username, display_name, created_at)
		VALUES ('b2xk', 'old', 'Old', '2000-01-01 00:00:00')`)
	require.NoError(t, err)

	got, err := store.Owner(t.Context())

	require.NoError(t, err)
	assert.Equal(t, owner.ID, got.ID)
}

func TestStore_AddOnlyPasskey_SavesItWhenThereIsNone(t *testing.T) {
	t.Parallel()
	store, _, owner := passkeylessOwner(t)

	require.NoError(t, store.AddOnlyPasskey(t.Context(), owner.ID, testCredential("new")))

	got, err := store.Owner(t.Context())
	require.NoError(t, err)
	require.Len(t, got.Credentials, 1)
	assert.Equal(t, []byte("new"), got.Credentials[0].ID)
}

func TestStore_AddOnlyPasskey_RefusesASecondOne(t *testing.T) {
	t.Parallel()
	store, _, owner := passkeylessOwner(t)
	require.NoError(t, store.AddOnlyPasskey(t.Context(), owner.ID, testCredential("new")))

	err := store.AddOnlyPasskey(t.Context(), owner.ID, testCredential("second"))

	require.ErrorIs(t, err, auth.ErrPasskeyRegistered)
	got, err := store.Owner(t.Context())
	require.NoError(t, err)
	assert.Len(t, got.Credentials, 1)
}
