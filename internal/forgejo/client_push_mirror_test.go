package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func pushMirrorServer(t *testing.T, status int, body any) *httptest.Server {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/demo-lab/infra/push_mirrors", func(w http.ResponseWriter, _ *http.Request) {
		if status != http.StatusOK {
			w.WriteHeader(status)

			return
		}
		writeJSON(t, w, body)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func TestReadPushMirrors_SaysHostAndCleanedErrorNeverTheAddress(t *testing.T) {
	t.Parallel()

	srv := pushMirrorServer(t, http.StatusOK, []map[string]any{{ //nolint:gosec // a made-up credential, to prove it is never served
		"remote_name":    "push-1",
		"remote_address": "https://ci-bot:hunter2@mirror.example.net/demo-lab/infra.git",
		"last_error":     "fatal: Authentication failed for 'https://ci-bot:hunter2@mirror.example.net/demo-lab/infra.git/'",
		"last_update":    "2026-12-20T06:00:00Z",
	}, {
		"remote_name":    "push-2",
		"remote_address": "https://other.example.net/x.git",
		"last_error":     "",
		"last_update":    "2026-12-20T06:00:00Z",
	}})
	client := forgejo.NewClient(srv.URL, "test-token")

	got, err := client.ReadPushMirrors(t.Context(), "demo-lab", "infra")

	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, dashboard.PushMirrorState{Name: "push-1", Host: "mirror.example.net", Error: "Authentication failed.", LastUpdate: got[0].LastUpdate}, got[0])
	assert.False(t, got[1].Failing())
}

func TestReadPushMirrors_AnErrorItCannotPutIntoWordsGetsTheFallback(t *testing.T) {
	t.Parallel()

	srv := pushMirrorServer(t, http.StatusOK, []map[string]any{{
		"remote_name": "push-1", "remote_address": "https://m.example.net/x.git", "last_error": "weird hunter2 thing",
	}})
	client := forgejo.NewClient(srv.URL, "test-token")

	got, err := client.ReadPushMirrors(t.Context(), "demo-lab", "infra")

	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.MirrorErrorFallback, got[0].Error)
}

func TestReadPushMirrors_RefusedRead_IsUnavailable(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusForbidden, http.StatusNotFound, http.StatusUnauthorized} {
		srv := pushMirrorServer(t, status, nil)
		client := forgejo.NewClient(srv.URL, "test-token")

		_, err := client.ReadPushMirrors(t.Context(), "demo-lab", "infra")

		assert.ErrorIs(t, err, dashboard.ErrMirrorsUnavailable, status)
	}
}

func TestReadPushMirrors_ServerError_IsAnError(t *testing.T) {
	t.Parallel()

	srv := pushMirrorServer(t, http.StatusInternalServerError, nil)
	client := forgejo.NewClient(srv.URL, "test-token")

	_, err := client.ReadPushMirrors(t.Context(), "demo-lab", "infra")

	require.Error(t, err)
	assert.NotErrorIs(t, err, dashboard.ErrMirrorsUnavailable)
}

func syncServer(t *testing.T, status int) *httptest.Server {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/demo-lab/infra/push_mirrors-sync", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPost, r.Method)
		w.WriteHeader(status)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func TestSyncPushMirrors_AsksTheForge(t *testing.T) {
	t.Parallel()

	client := forgejo.NewClient(syncServer(t, http.StatusOK).URL, "test-token")

	require.NoError(t, client.SyncPushMirrors(t.Context(), "demo-lab", "infra"))
}

func TestSyncPushMirrors_ATokenThatMayNotSync_IsNotAllowed(t *testing.T) {
	t.Parallel()

	client := forgejo.NewClient(syncServer(t, http.StatusForbidden).URL, "test-token")

	err := client.SyncPushMirrors(t.Context(), "demo-lab", "infra")

	assert.ErrorIs(t, err, dashboard.ErrMirrorSyncNotAllowed)
}
