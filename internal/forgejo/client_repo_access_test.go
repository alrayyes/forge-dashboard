package forgejo_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// pagedList answers path with items a page at a time, the way Forgejo does,
// or with status when it isn't 0.
func pagedList(t *testing.T, mux *http.ServeMux, path string, status int, items []any) {
	t.Helper()
	mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
		if status != 0 {
			w.WriteHeader(status)

			return
		}
		p, _ := strconv.Atoi(r.URL.Query().Get("page"))
		size, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		p, size = max(p, 1), max(size, 1)
		from, to := min((p-1)*size, len(items)), min(p*size, len(items))
		if to < len(items) {
			w.Header().Set("Link", fmt.Sprintf("<%s?page=%d&limit=%d>; rel=\"next\"", r.URL.Path, p+1, size))
		}
		writeJSON(t, w, items[from:to])
	})
}

// accessServer serves one private repository, its deploy keys and
// collaborators, and answers keysStatus or collabStatus instead when they
// aren't 0.
func accessServer(t *testing.T, keys []map[string]any, logins []string, keysStatus, collabStatus int) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/demo-lab/infra", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"full_name": "demo-lab/infra", "private": true})
	})
	keyItems := make([]any, 0, len(keys))
	for _, k := range keys {
		keyItems = append(keyItems, k)
	}
	users := make([]any, 0, len(logins))
	for _, l := range logins {
		users = append(users, map[string]any{"login": l, "id": 1})
	}
	pagedList(t, mux, "/api/v1/repos/demo-lab/infra/keys", keysStatus, keyItems)
	pagedList(t, mux, "/api/v1/repos/demo-lab/infra/collaborators", collabStatus, users)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func TestReadRepoAccess_ListsKeysAndCollaboratorsWithoutKeyMaterial(t *testing.T) {
	t.Parallel()
	srv := accessServer(t, []map[string]any{
		{"id": 11, "title": "ci", "read_only": false, "key": "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIsecretmaterial", "fingerprint": "SHA256:abcdef"},
		{"id": 12, "title": "mirror", "read_only": true, "key": "ssh-ed25519 AAAAother", "fingerprint": "SHA256:ghijkl"},
	}, []string{"alice", "bob"}, 0, 0)
	client := forgejo.NewClient(srv.URL, "test-token")

	got, err := client.ReadRepoAccess(t.Context(), "demo-lab", "infra")

	require.NoError(t, err)
	assert.Equal(t, dashboard.RepoAccess{
		Visibility:    dashboard.VisibilityPrivate,
		Keys:          []dashboard.AccessKey{{ID: "11", Title: "ci", CanWrite: true}, {ID: "12", Title: "mirror"}},
		Collaborators: []string{"alice", "bob"},
	}, got)
	assert.NotContains(t, fmt.Sprintf("%+v", got), "secretmaterial")
	assert.NotContains(t, fmt.Sprintf("%+v", got), "SHA256")
}

func TestReadRepoAccess_ReadsEveryPage(t *testing.T) {
	t.Parallel()
	logins := make([]string, 0, 120)
	for i := range 120 {
		logins = append(logins, fmt.Sprintf("user%03d", i))
	}
	srv := accessServer(t, nil, logins, 0, 0)
	client := forgejo.NewClient(srv.URL, "test-token")

	got, err := client.ReadRepoAccess(t.Context(), "demo-lab", "infra")

	require.NoError(t, err)
	assert.Equal(t, logins, got.Collaborators)
}

func TestReadRepoAccess_RefusedRead_IsUnavailable(t *testing.T) {
	t.Parallel()
	for _, status := range []int{http.StatusForbidden, http.StatusNotFound, http.StatusUnauthorized} {
		for name, srv := range map[string]*httptest.Server{
			"keys":          accessServer(t, nil, nil, status, 0),
			"collaborators": accessServer(t, nil, nil, 0, status),
		} {
			client := forgejo.NewClient(srv.URL, "test-token")

			_, err := client.ReadRepoAccess(t.Context(), "demo-lab", "infra")

			assert.ErrorIs(t, err, dashboard.ErrAccessUnavailable, "%s %d", name, status)
		}
	}
}

func TestReadRepoAccess_AServerErrorIsAFailureNotAnEmptyList(t *testing.T) {
	t.Parallel()
	srv := accessServer(t, nil, nil, http.StatusInternalServerError, 0)
	client := forgejo.NewClient(srv.URL, "test-token")

	_, err := client.ReadRepoAccess(t.Context(), "demo-lab", "infra")

	require.Error(t, err)
	assert.NotErrorIs(t, err, dashboard.ErrAccessUnavailable)
}
