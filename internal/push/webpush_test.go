package push_test

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"net"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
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
	sender := push.WebPush{Subject: "https://board.example", Client: push.NewClient(func(net.IP) bool { return true })}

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

func TestWebPush_DefaultClientNeverReachesAnInternalAddress(t *testing.T) {
	t.Parallel()
	keys, err := push.GenerateVAPID()
	require.NoError(t, err)
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		w.WriteHeader(http.StatusCreated)
	}))
	t.Cleanup(srv.Close)

	err = push.WebPush{Subject: "https://board.example"}.Send(t.Context(), device(t, srv.URL), []byte("{}"), keys)

	require.Error(t, err)
	assert.Zero(t, hits.Load(), "the loopback server must not be dialled")
}

func TestWebPush_ARedirectIsNotFollowed(t *testing.T) {
	t.Parallel()
	keys, err := push.GenerateVAPID()
	require.NoError(t, err)
	var inner atomic.Int32
	internal := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		inner.Add(1)
		w.WriteHeader(http.StatusCreated)
	}))
	t.Cleanup(internal.Close)
	redirector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, internal.URL, http.StatusFound)
	}))
	t.Cleanup(redirector.Close)
	sender := push.WebPush{Subject: "https://board.example", Client: push.NewClient(func(net.IP) bool { return true })}

	err = sender.Send(t.Context(), device(t, redirector.URL), []byte("{}"), keys)

	require.Error(t, err)
	require.NotErrorIs(t, err, push.ErrGone)
	assert.Zero(t, inner.Load())
}

func TestWebPush_AFailedSendNamesTheHostNotTheDevice(t *testing.T) {
	t.Parallel()
	keys, err := push.GenerateVAPID()
	require.NoError(t, err)
	sender := push.WebPush{Subject: "https://board.example", Client: push.NewClient(func(net.IP) bool { return false })}
	sub := device(t, "https://localhost:1/secret-device-token")

	err = sender.Send(t.Context(), sub, []byte("{}"), keys)

	require.Error(t, err)
	assert.NotContains(t, err.Error(), "secret-device-token")
	assert.Contains(t, err.Error(), "localhost")
}

func TestPublicOnly(t *testing.T) {
	t.Parallel()
	for addr, want := range map[string]bool{
		"8.8.8.8": true, "2606:4700:4700::1111": true,
		"127.0.0.1": false, "::1": false, "10.1.2.3": false, "172.16.0.1": false, "192.168.1.1": false,
		"169.254.169.254": false, "fe80::1": false, "fd00::1": false, "100.64.0.1": false,
		"0.0.0.0": false, "224.0.0.1": false, "::ffff:127.0.0.1": false, "::ffff:10.0.0.1": false,
	} {
		assert.Equal(t, want, push.PublicOnly(net.ParseIP(addr)), addr)
	}
}
