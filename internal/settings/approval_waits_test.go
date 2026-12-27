package settings_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestClaimApprovalWait_IsNewOnceUntilForgotten(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	claim := func(wait string) bool {
		t.Helper()
		fresh, err := store.ClaimApprovalWait(t.Context(), wait)
		require.NoError(t, err)

		return fresh
	}

	assert.True(t, claim("a run 9 environment 1"))
	assert.True(t, claim("a run 90 environment 1"))
	assert.False(t, claim("a run 9 environment 1"))
	require.NoError(t, store.ForgetApprovalWaits(t.Context(), "a run 9 "))
	assert.True(t, claim("a run 9 environment 1"))
	assert.False(t, claim("a run 90 environment 1"))
}
