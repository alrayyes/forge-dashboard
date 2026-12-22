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

// accessServer serves one repository's deploy keys and collaborators, a page
// at a time the way Forgejo does, and answers keysStatus or collabStatus when
// they aren't 200.
func accessServer(t *testing.T, keys []map[string]any, logins []string, keysStatus, collabStatus int) *httptest.Server {
	t.Helper()
	page := func(r *http.Request, n int) (from, to int, next string) {
		p, _ := strconv.Atoi(r.URL.Query().Get("page"))
		size, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		if p < 1 {
			p = 1
		}
		if size < 1 {
			size = 50
		}
		from, to = min((p-1)*size, n), min(p*size, n)
		if to < n {
			next = fmt.Sprintf("<%s?page=%d&limit=%d>; rel=\"next\"", r.URL.Path, p+1, size)
		}

		return from, to, next
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/demo-lab/infra/keys", func(w http.ResponseWriter, r *http.Request) {
		if keysStatus != 0 {
			w.WriteHeader(keysStatus)

			return
		}
		from, to, next := page(r, len(keys))
		if next != "" {
			w.Header().Set("Link", next)
		}
		writeJSON(t, w, keys[from:to])
	})
	mux.HandleFunc("/api/v1/repos/demo-lab/infra/collaborators", func(w http.ResponseWriter, r *http.Request) {
		if collabStatus != 0 {
			w.WriteHeader(collabStatus)

			return
		}
		from, to, next := page(r, len(logins))
		if next != "" {
			w.Header().Set("Link", next)
		}
		users := make([]map[string]any, 0, to-from)
		for _, l := range logins[from:to] {
			users = append(users, map[string]any{"login": l, "id": 1})
		}
		writeJSON(t, w, users)
	})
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
