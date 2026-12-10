package auth_test

import (
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_SessionKind_DefaultsToPasskey(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	token, err := store.CreateSession(t.Context(), time.Hour)
	require.NoError(t, err)

	kind, err := store.SessionKind(t.Context(), token)

	require.NoError(t, err)
	assert.Equal(t, auth.SessionPasskey, kind)
}

func TestStore_SessionKind_ForgeSessionIsRemembered(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	token, err := store.CreateSessionOfKind(t.Context(), time.Hour, auth.SessionForge)
	require.NoError(t, err)

	kind, err := store.SessionKind(t.Context(), token)

	require.NoError(t, err)
	assert.Equal(t, auth.SessionForge, kind)
}

func TestStore_SessionKind_UnknownToken_IsNotFound(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)

	_, err := store.SessionKind(t.Context(), "nope")

	assert.ErrorIs(t, err, auth.ErrNotFound)
}

func TestStore_Init_SessionsFromBeforeTheKindColumnCountAsPasskey(t *testing.T) {
	t.Parallel()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "auth.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	_, err = db.ExecContext(t.Context(), `
		CREATE TABLE sessions (token TEXT PRIMARY KEY, expires_at TIMESTAMP NOT NULL, created_at TIMESTAMP NOT NULL);
		INSERT INTO sessions VALUES ('old', '2999-01-01 00:00:00', '2026-01-01 00:00:00')`)
	require.NoError(t, err)
	store := auth.NewStore(db)
	require.NoError(t, store.Init(t.Context()))

	kind, err := store.SessionKind(t.Context(), "old")

	require.NoError(t, err)
	assert.Equal(t, auth.SessionPasskey, kind)
}
