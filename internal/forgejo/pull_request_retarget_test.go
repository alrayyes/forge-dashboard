package forgejo_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.PullRequestRetargeter = (*forgejo.Client)(nil)

// retargetServer plays a Forgejo of one version holding pull request 5, which
// targets base. Its edit route changes the base the way the real one does.
type retargetServer struct {
	version string
	base    string

	mu      sync.Mutex
	patches []map[string]any
}

func (s *retargetServer) start(t *testing.T) *forgejo.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/version", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"version": s.version})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		if r.Method == http.MethodPatch {
			var edit map[string]any
			assert.NoError(t, json.NewDecoder(r.Body).Decode(&edit))
			s.patches = append(s.patches, edit)
			if b, ok := edit["base"].(string); ok && b != "" {
				s.base = b
			}
		}
		writeJSON(t, w, map[string]any{"number": 5, "base": map[string]any{"ref": s.base}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token", "")
}

func (s *retargetServer) patchesSeen() []map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]map[string]any(nil), s.patches...)
}

// The edit route takes a base on every Forgejo the dashboard supports, from 7
// (the first that can be told from a Gitea) to the current major, and on a
// Gitea.
func TestRetargetPullRequest_ChangesTheBaseOnEverySupportedVersion(t *testing.T) {
	t.Parallel()
	for _, version := range []string{
		"7.0.0+gitea-1.21.0",
		"11.0.0+gitea-1.22.0",
		"16.0.6+gitea-1.22.0",
		"17.0.0+gitea-1.22.0",
		"1.22.0",
	} {
		t.Run(version, func(t *testing.T) {
			t.Parallel()
			s := &retargetServer{version: version, base: "feat/parent"}
			c := s.start(t)

			_, retargetErr := c.RetargetPullRequest(t.Context(), "alrayyes", "a", 5, "main")
			require.NoError(t, retargetErr)

			base, err := c.PullRequestBase(t.Context(), "alrayyes", "a", 5)
			require.NoError(t, err)
			assert.Equal(t, "main", base)
		})
	}
}

func TestRetargetPullRequest_SendsOnlyTheBase(t *testing.T) {
	t.Parallel()
	s := &retargetServer{version: "16.0.6+gitea-1.22.0", base: "feat/parent"}

	_, retargetErr := s.start(t).RetargetPullRequest(t.Context(), "alrayyes", "a", 5, "main")
	require.NoError(t, retargetErr)

	patches := s.patchesSeen()
	require.Len(t, patches, 1)
	assert.Equal(t, "main", patches[0]["base"])
	assert.Nil(t, patches[0]["state"])
}

func TestRetargetPullRequest_LeavesAPullRequestTheForgeAlreadyRetargeted(t *testing.T) {
	t.Parallel()
	s := &retargetServer{version: "16.0.6+gitea-1.22.0", base: "main"}

	sent, retargetErr := s.start(t).RetargetPullRequest(t.Context(), "alrayyes", "a", 5, "main")
	require.NoError(t, retargetErr)
	assert.False(t, sent, "nothing was written")

	assert.Empty(t, s.patchesSeen())
}

func TestRetargetPullRequest_AForgeRefusalIsAClientError(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/version", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"version": "16.0.6+gitea-1.22.0"})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPatch {
			w.WriteHeader(http.StatusConflict)

			return
		}
		writeJSON(t, w, map[string]any{"number": 5, "base": map[string]any{"ref": "feat/parent"}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	_, err := forgejo.NewClient(srv.URL, "test-token", "").RetargetPullRequest(t.Context(), "alrayyes", "a", 5, "main")

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorConflict, clientErr.Kind)
}

func TestRetargetPullRequest_ABaseTheForgeDoesNotHaveIsNotFound(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/version", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"version": "16.0.6+gitea-1.22.0"})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPatch {
			w.WriteHeader(http.StatusNotFound)

			return
		}
		writeJSON(t, w, map[string]any{"number": 5, "base": map[string]any{"ref": "feat/parent"}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	_, err := forgejo.NewClient(srv.URL, "test-token", "").RetargetPullRequest(t.Context(), "alrayyes", "a", 5, "gone")

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
}
