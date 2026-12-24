package main

import (
	"bytes"
	"log/slog"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// An owner can hold no passkey and still be the owner. Registration is closed
// for them, so the reset is what reopens it.
func newPasskeylessResetFixture(t *testing.T) resetFixture {
	t.Helper()
	f := newResetFixture(t, true)
	_, err := f.db.ExecContext(t.Context(), `UPDATE users SET credentials_json = '[]'`)
	require.NoError(t, err)

	return f
}

func TestResetPasskeys_OwnerWithoutAPasskey_AsksForYes(t *testing.T) {
	f := newPasskeylessResetFixture(t)
	var out bytes.Buffer

	err := resetPasskeys(t.Context(), f.db, f.path, resetOptions{}, &out, slog.Default())

	require.ErrorIs(t, err, errResetNeedsYes)
	assert.Contains(t, out.String(), "--yes")
	owned, err := f.store.HasOwner(t.Context())
	require.NoError(t, err)
	assert.True(t, owned)
}

func TestResetPasskeys_OwnerWithoutAPasskey_WithYes_ReopensRegistration(t *testing.T) {
	f := newPasskeylessResetFixture(t)
	var out bytes.Buffer

	err := resetPasskeys(t.Context(), f.db, f.path, resetOptions{Yes: true}, &out, slog.Default())

	require.NoError(t, err)
	owned, err := f.store.HasOwner(t.Context())
	require.NoError(t, err)
	assert.False(t, owned)
	owner, err := f.store.Owner(t.Context())
	require.NoError(t, err)
	assert.Equal(t, f.owner.ID, owner.ID, "the row the settings hang off stays")
}
