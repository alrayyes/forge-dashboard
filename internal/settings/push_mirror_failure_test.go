package settings_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_ReconcilePushMirrors(t *testing.T) {
	t.Parallel()

	start := time.Date(2026, 12, 20, 6, 0, 0, 0, time.UTC)

	t.Run("a mirror seen failing is dated from the first time it was seen", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)

		_, err := store.ReconcilePushMirrors(t.Context(), "forgejo", "demo-lab/infra", []string{"m1"}, start)
		require.NoError(t, err)
		since, err := store.ReconcilePushMirrors(t.Context(), "forgejo", "demo-lab/infra", []string{"m1"}, start.Add(6*time.Hour))
		require.NoError(t, err)

		assert.True(t, since["m1"].Equal(start), "got %v", since["m1"])
	})

	t.Run("a mirror that recovers is forgotten, so the next failure starts a new count", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)

		_, err := store.ReconcilePushMirrors(t.Context(), "forgejo", "demo-lab/infra", []string{"m1"}, start)
		require.NoError(t, err)
		_, err = store.ReconcilePushMirrors(t.Context(), "forgejo", "demo-lab/infra", nil, start.Add(time.Hour))
		require.NoError(t, err)
		since, err := store.ReconcilePushMirrors(t.Context(), "forgejo", "demo-lab/infra", []string{"m1"}, start.Add(2*time.Hour))
		require.NoError(t, err)

		assert.True(t, since["m1"].Equal(start.Add(2*time.Hour)), "got %v", since["m1"])
	})

	t.Run("another repository's mirror is left alone", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)

		_, err := store.ReconcilePushMirrors(t.Context(), "forgejo", "demo-lab/other", []string{"m1"}, start)
		require.NoError(t, err)
		_, err = store.ReconcilePushMirrors(t.Context(), "forgejo", "demo-lab/infra", nil, start.Add(time.Hour))
		require.NoError(t, err)
		since, err := store.ReconcilePushMirrors(t.Context(), "forgejo", "demo-lab/other", []string{"m1"}, start.Add(2*time.Hour))
		require.NoError(t, err)

		assert.True(t, since["m1"].Equal(start), "got %v", since["m1"])
	})
}
