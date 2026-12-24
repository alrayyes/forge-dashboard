package singleuser_test

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/singleuser"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

type fixture struct {
	db   *sql.DB
	auth *auth.Store
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "forge-dashboard.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	authStore := auth.NewStore(db)
	require.NoError(t, authStore.Init(t.Context()))

	return &fixture{db: db, auth: authStore}
}

// addUser registers a user, with a passkey or as an abandoned registration.
func (f *fixture) addUser(t *testing.T, name string, passkey bool) *auth.User {
	t.Helper()
	u, err := f.auth.CreateUser(t.Context(), name, name)
	require.NoError(t, err)
	if passkey {
		// AddCredential acts for the owner; this fixture needs it on this user.
		creds, err := json.Marshal([]webauthn.Credential{{ID: []byte("cred-" + name), PublicKey: []byte("pk")}})
		require.NoError(t, err)
		_, err = f.db.ExecContext(t.Context(), `UPDATE users SET credentials_json = ? WHERE id = ?`, string(creds), base64.RawURLEncoding.EncodeToString(u.ID))
		require.NoError(t, err)
	}
	time.Sleep(2 * time.Millisecond) // created_at must differ between users

	return u
}

func TestOwnerUsername_IsTheOldestUserHoldingAPasskey(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.addUser(t, "half", false)
	f.addUser(t, "ryan", true)
	f.addUser(t, "sam", true)

	name, found, err := singleuser.OwnerUsername(t.Context(), f.db)

	require.NoError(t, err)
	assert.True(t, found)
	assert.Equal(t, "ryan", name)
}

func TestOwnerUsername_NoPasskeyYet_ReportsNotFound(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.addUser(t, "half", false)

	_, found, err := singleuser.OwnerUsername(t.Context(), f.db)

	require.NoError(t, err)
	assert.False(t, found)
}

func TestOwnerUsername_AnOwnerWithNoPasskeyLeftIsStillTheOwner(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	owner := f.addUser(t, "ryan", false)
	_, err := f.db.ExecContext(t.Context(), `UPDATE users SET claimed = 1 WHERE id = ?`, base64.RawURLEncoding.EncodeToString(owner.ID))
	require.NoError(t, err)

	name, found, err := singleuser.OwnerUsername(t.Context(), f.db)

	require.NoError(t, err)
	assert.True(t, found)
	assert.Equal(t, "ryan", name)
}

// The e2e reset and the store each pick the owner; if they ever disagreed, the
// reset would keep one user and the store serve another.
func TestOwnerUsername_AgreesWithTheStoreWhenAnOlderUserHasNoPasskey(t *testing.T) {
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "app.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	store := auth.NewStore(db)
	require.NoError(t, store.Init(t.Context()))
	for _, stmt := range []string{
		`INSERT INTO users (id, username, display_name, credentials_json, created_at) VALUES ('YQ', 'old', 'Old', '[]', '2025-01-01 00:00:00')`,
		`INSERT INTO users (id, username, display_name, credentials_json, created_at) VALUES ('Yg', 'holder', 'H', '[{}]', '2026-01-01 00:00:00')`,
		`INSERT INTO users (id, username, display_name, credentials_json, created_at) VALUES ('Yw', 'later', 'L', '[{}]', '2026-02-01 00:00:00')`,
	} {
		_, err := db.ExecContext(t.Context(), stmt)
		require.NoError(t, err)
	}

	name, found, err := singleuser.OwnerUsername(t.Context(), db)
	require.NoError(t, err)
	require.True(t, found)
	owner, err := store.Owner(t.Context())
	require.NoError(t, err)

	assert.Equal(t, "holder", name)
	assert.Equal(t, name, owner.Username)
}
