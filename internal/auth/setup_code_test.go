package auth_test

import (
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// resetBoard is an owned board after reset-passkeys, with the code it printed.
func resetBoard(t *testing.T) (*auth.Store, *auth.User, string) {
	t.Helper()
	store, _, u := passkeylessOwner(t)
	res, err := store.ResetPasskeys(t.Context(), false)
	require.NoError(t, err)

	return store, u, res.SetupCode
}

func TestSetupCode_ResetPrintsSixteenCharactersAndStoresOnlyAHash(t *testing.T) {
	t.Parallel()
	store, db, _ := passkeylessOwner(t)

	res, err := store.ResetPasskeys(t.Context(), false)

	require.NoError(t, err)
	assert.Regexp(t, `^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$`, res.SetupCode)
	var stored string
	require.NoError(t, db.QueryRowContext(t.Context(), `SELECT code_hash FROM setup_codes`).Scan(&stored))
	assert.Len(t, stored, 64)
	assert.NotContains(t, stored, strings.ReplaceAll(res.SetupCode, "-", ""))
}

func TestSetupCode_NeverOwnedBoard_AsksNoCode(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)

	waiting, err := store.AwaitingSetup(t.Context())

	require.NoError(t, err)
	assert.False(t, waiting)
}

func TestSetupCode_WrongCode_IsRefused(t *testing.T) {
	t.Parallel()
	store, _, _ := resetBoard(t)

	_, err := store.AcceptSetupCode(t.Context(), "0000-0000-0000-0000", time.Now())

	assert.ErrorIs(t, err, auth.ErrSetupCodeRefused)
}

func TestSetupCode_NoResetBoard_RefusesAnyCode(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)

	_, err := store.AcceptSetupCode(t.Context(), "", time.Now())

	assert.ErrorIs(t, err, auth.ErrSetupCodeRefused)
}

func TestSetupCode_RightCode_WorksOnce(t *testing.T) {
	t.Parallel()
	store, _, code := resetBoard(t)
	now := time.Now()

	pass, err := store.AcceptSetupCode(t.Context(), code, now)
	require.NoError(t, err)
	require.NotEmpty(t, pass)
	_, err = store.AcceptSetupCode(t.Context(), code, now)

	assert.ErrorIs(t, err, auth.ErrSetupCodeRefused)
}

func TestSetupCode_CaseDashesSpacesAndLookAlikesDoNotMatter(t *testing.T) {
	t.Parallel()
	store, _, code := resetBoard(t)
	typed := " " + strings.ToLower(strings.ReplaceAll(code, "-", " ")) + " "
	typed = strings.NewReplacer("0", "o", "1", "l").Replace(typed)

	_, err := store.AcceptSetupCode(t.Context(), typed, time.Now())

	assert.NoError(t, err)
}

func TestSetupCode_OnlyTheAcceptedBrowserCanFinish(t *testing.T) {
	t.Parallel()
	store, u, code := resetBoard(t)
	now := time.Now()
	pass, err := store.AcceptSetupCode(t.Context(), code, now)
	require.NoError(t, err)

	for name, other := range map[string]string{"no pass": "", "another pass": "not-the-pass"} {
		err := store.AddFirstCredential(t.Context(), u.ID, testCredential("intruder"), other)
		require.ErrorIs(t, err, auth.ErrSetupCodeRequired, name)
	}
	assertOwner(t, store, false)

	require.NoError(t, store.AddFirstCredential(t.Context(), u.ID, testCredential("mine"), pass))
	assertOwner(t, store, true)
	waiting, err := store.AwaitingSetup(t.Context())
	require.NoError(t, err)
	assert.False(t, waiting)
}

func TestSetupCode_PassRunsOut(t *testing.T) {
	t.Parallel()
	store, u, code := resetBoard(t)
	pass, err := store.AcceptSetupCode(t.Context(), code, time.Now().Add(-auth.SetupPassTTL-time.Second))
	require.NoError(t, err)

	ok, err := store.HasSetupPass(t.Context(), pass, time.Now())
	require.NoError(t, err)
	assert.False(t, ok)
	err = store.AddFirstCredential(t.Context(), u.ID, testCredential("late"), pass)
	require.ErrorIs(t, err, auth.ErrSetupCodeRequired)
}

func TestSetupCode_ANewCodeReplacesTheOldOneAndItsPass(t *testing.T) {
	t.Parallel()
	store, _, code := resetBoard(t)
	pass, err := store.AcceptSetupCode(t.Context(), code, time.Now())
	require.NoError(t, err)

	next, err := store.NewSetupCode(t.Context())
	require.NoError(t, err)

	assert.NotEqual(t, code, next)
	ok, err := store.HasSetupPass(t.Context(), pass, time.Now())
	require.NoError(t, err)
	assert.False(t, ok)
	_, err = store.AcceptSetupCode(t.Context(), next, time.Now())
	assert.NoError(t, err)
}

func TestSetupCode_NoPasskeyCanBeAddedAroundIt(t *testing.T) {
	t.Parallel()
	store, u, _ := resetBoard(t)

	err := store.AddCredential(t.Context(), testCredential("by-token"))
	require.ErrorIs(t, err, auth.ErrSetupCodeRequired)
	err = store.AddOnlyPasskey(t.Context(), u.ID, testCredential("by-token"))
	require.ErrorIs(t, err, auth.ErrSetupCodeRequired)
	assertOwner(t, store, false)
}
