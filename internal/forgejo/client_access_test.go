package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func accessServer(t *testing.T, keys, collaborators func(w http.ResponseWriter, r *http.Request)) *httptest.Server {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/demo-lab/infra/keys", keys)
	mux.HandleFunc("/api/v1/repos/demo-lab/infra/collaborators", collaborators)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func answer(t *testing.T, body any) func(http.ResponseWriter, *http.Request) {
	t.Helper()

	return func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") > "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, body)
	}
}

func refuse(status int) func(http.ResponseWriter, *http.Request) {
	return func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(status) }
}

func TestReadAccess_SaysKeyTitleAndWriteFlagAndCollaboratorLoginNeverKeyMaterial(t *testing.T) {
	t.Parallel()

	srv := accessServer(t,
		answer(t, []map[string]any{{
			"id": 7, "title": "build-server", "read_only": false,
			"key": "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMadeUpKeyMaterialOnly", "fingerprint": "SHA256:made-up-fingerprint",
			"created_at": "2026-12-20T06:00:00Z",
		}, {
			"id": 8, "title": "backup", "read_only": true, "created_at": "2026-12-20T07:00:00Z",
		}}),
		answer(t, []map[string]any{{"login": "demo-friend"}}))

	got, err := forgejo.NewClient(srv.URL, "test-token").ReadAccess(t.Context(), "demo-lab", "infra")

	require.NoError(t, err)
	require.Len(t, got.Keys, 2)
	assert.Equal(t, "7", got.Keys[0].ID)
	assert.Equal(t, "build-server", got.Keys[0].Title)
	assert.True(t, got.Keys[0].CanWrite)
	assert.False(t, got.Keys[1].CanWrite)
	assert.Equal(t, []string{"demo-friend"}, got.Collaborators)
	assert.NotContains(t, strings.Join([]string{got.Keys[0].Title, got.Keys[0].ID}, " "), "ssh-ed25519")
}

func TestReadAccess_ARefusedRead_IsRefused(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusForbidden, http.StatusNotFound, http.StatusUnauthorized} {
		for name, srv := range map[string]*httptest.Server{
			"keys":          accessServer(t, refuse(status), answer(t, []map[string]any{})),
			"collaborators": accessServer(t, answer(t, []map[string]any{}), refuse(status)),
		} {
			_, err := forgejo.NewClient(srv.URL, "test-token").ReadAccess(t.Context(), "demo-lab", "infra")

			assert.ErrorIs(t, err, dashboard.ErrAccessRefused, "%s %d", name, status)
		}
	}
}

func TestReadAccess_ServerError_IsAnError(t *testing.T) {
	t.Parallel()

	srv := accessServer(t, refuse(http.StatusInternalServerError), answer(t, []map[string]any{}))

	_, err := forgejo.NewClient(srv.URL, "test-token").ReadAccess(t.Context(), "demo-lab", "infra")

	require.Error(t, err)
	assert.NotErrorIs(t, err, dashboard.ErrAccessRefused)
}
