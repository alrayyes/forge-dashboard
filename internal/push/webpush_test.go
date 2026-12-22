package push_test

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// pushService answers every send with status and keeps the headers it saw.
func pushService(t *testing.T, status int) (*httptest.Server, *http.Header) {
	t.Helper()
	seen := &http.Header{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*seen = r.Header.Clone()
		w.WriteHeader(status)
	}))
	t.Cleanup(srv.Close)

	return srv, seen
}

// device is a subscription pointing at a, with the keys a browser would make.
func device(t *testing.T, endpoint string) push.Subscription {
	t.Helper()
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	require.NoError(t, err)
	secret := make([]byte, 16)
	_, err = rand.Read(secret)
	require.NoError(t, err)

	return push.Subscription{
		Endpoint: endpoint,
		P256dh:   base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()),
		Auth:     base64.RawURLEncoding.EncodeToString(secret),
	}
}

func TestWebPush_Send(t *testing.T) {
	t.Parallel()
	keys, err := push.GenerateVAPID()
	require.NoError(t, err)
	sender := push.WebPush{Subject: "https://board.example"}

	t.Run("a created answer is a delivery, signed with our key and encrypted", func(t *testing.T) {
		t.Parallel()
		srv, seen := pushService(t, http.StatusCreated)

		err := sender.Send(t.Context(), device(t, srv.URL), []byte(`{"title":"x"}`), keys)

		require.NoError(t, err)
		assert.Contains(t, seen.Get("Authorization"), "vapid")
		assert.Equal(t, "aes128gcm", seen.Get("Content-Encoding"))
		assert.NotEmpty(t, seen.Get("TTL"))
	})

	for _, status := range []int{http.StatusNotFound, http.StatusGone} {
		t.Run("the push service saying the subscription is gone is ErrGone", func(t *testing.T) {
			t.Parallel()
			srv, _ := pushService(t, status)

			err := sender.Send(t.Context(), device(t, srv.URL), []byte("{}"), keys)

			assert.ErrorIs(t, err, push.ErrGone)
		})
	}

	t.Run("any other refusal is an error but not ErrGone", func(t *testing.T) {
		t.Parallel()
		srv, _ := pushService(t, http.StatusInternalServerError)

		err := sender.Send(t.Context(), device(t, srv.URL), []byte("{}"), keys)

		require.Error(t, err)
		assert.NotErrorIs(t, err, push.ErrGone)
	})
}
