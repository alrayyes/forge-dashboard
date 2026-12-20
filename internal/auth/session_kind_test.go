package auth_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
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
