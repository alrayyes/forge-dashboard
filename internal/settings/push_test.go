package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_PushPreferences(t *testing.T) {
	t.Parallel()

	t.Run("nothing chosen yet says so, so the defaults apply", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)

		_, ok, err := store.PushPreferences(t.Context())

		require.NoError(t, err)
		assert.False(t, ok)
	})

	t.Run("a choice is kept, and a later one replaces it", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)
		require.NoError(t, store.SavePushPreferences(t.Context(), push.Preferences{BranchRed: true}))
		want := push.Preferences{BranchGreen: true, RunHeld: true}
		require.NoError(t, store.SavePushPreferences(t.Context(), want))

		got, ok, err := store.PushPreferences(t.Context())

		require.NoError(t, err)
		assert.True(t, ok)
		assert.Equal(t, want, got)
	})
}

func TestStore_PushSubscriptions(t *testing.T) {
	t.Parallel()
	phone := push.Subscription{Endpoint: "https://push.example/phone", P256dh: "k1", Auth: "a1"}
	laptop := push.Subscription{Endpoint: "https://push.example/laptop", P256dh: "k2", Auth: "a2"}

	t.Run("a saved device is listed, and saving it again replaces its keys", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)
		require.NoError(t, store.SavePushSubscription(t.Context(), phone))
		renewed := push.Subscription{Endpoint: phone.Endpoint, P256dh: "k9", Auth: "a9"}
		require.NoError(t, store.SavePushSubscription(t.Context(), renewed))

		got, err := store.PushSubscriptions(t.Context())

		require.NoError(t, err)
		assert.Equal(t, []push.Subscription{renewed}, got)
	})

	t.Run("deleting one leaves the other, and deleting a stranger is no error", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)
		require.NoError(t, store.SavePushSubscription(t.Context(), phone))
		require.NoError(t, store.SavePushSubscription(t.Context(), laptop))

		require.NoError(t, store.DeletePushSubscription(t.Context(), phone.Endpoint))
		require.NoError(t, store.DeletePushSubscription(t.Context(), "https://push.example/nobody"))
		got, err := store.PushSubscriptions(t.Context())

		require.NoError(t, err)
		assert.Equal(t, []push.Subscription{laptop}, got)
	})
}

func TestStore_PushVAPID(t *testing.T) {
	t.Parallel()

	t.Run("none until one is saved", func(t *testing.T) {
		t.Parallel()
		store, _ := newTokenStore(t)

		_, ok, err := store.PushVAPID(t.Context())

		require.NoError(t, err)
		assert.False(t, ok)
	})

	t.Run("the first pair stays and the private half is encrypted at rest", func(t *testing.T) {
		t.Parallel()
		store, db := newTokenStore(t)
		require.NoError(t, store.SavePushVAPIDIfAbsent(t.Context(), push.VAPID{Public: "pub1", Private: "secret1"}))
		require.NoError(t, store.SavePushVAPIDIfAbsent(t.Context(), push.VAPID{Public: "pub2", Private: "secret2"}))

		got, ok, err := store.PushVAPID(t.Context())

		require.NoError(t, err)
		require.True(t, ok)
		assert.Equal(t, push.VAPID{Public: "pub1", Private: "secret1"}, got)
		var raw string
		require.NoError(t, db.QueryRowContext(t.Context(), `SELECT private_key FROM push_vapid`).Scan(&raw))
		assert.NotContains(t, raw, "secret1")
	})
}
