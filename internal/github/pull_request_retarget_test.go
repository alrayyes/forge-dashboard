package github_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.PullRequestRetargeter = (*github.Client)(nil)

// retargetServer plays GitHub holding pull request 5, which targets base.
type retargetServer struct {
	base string

	mu      sync.Mutex
	patches []map[string]any
}

func (s *retargetServer) start(t *testing.T) *github.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		if r.Method == http.MethodPatch {
			var edit map[string]any
			assert.NoError(t, json.NewDecoder(r.Body).Decode(&edit))
			s.patches = append(s.patches, edit)
			if b, ok := edit["base"].(string); ok {
				s.base = b
			}
		}
		writeJSON(t, w, map[string]any{"number": 5, "base": map[string]any{"ref": s.base}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", "", srv.URL)
}

func (s *retargetServer) patchesSeen() []map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]map[string]any(nil), s.patches...)
}

// GitHub retargets a child itself when the parent's branch is deleted, so the
// check that comes first has to see that and send nothing.
func TestRetargetPullRequest_LeavesAPullRequestGitHubAlreadyRetargeted(t *testing.T) {
	t.Parallel()
	s := &retargetServer{base: "main"}

	sent, retargetErr := s.start(t).RetargetPullRequest(t.Context(), "alrayyes", "a", 5, "main")
	require.NoError(t, retargetErr)
	assert.False(t, sent, "nothing was written")

	assert.Empty(t, s.patchesSeen())
}

func TestPullRequestBase_IsTheBranchItTargetsNow(t *testing.T) {
	t.Parallel()
	s := &retargetServer{base: "feat/parent"}

	base, err := s.start(t).PullRequestBase(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, "feat/parent", base)
}

func TestRetargetPullRequest_PointsAStillStackedPullRequestAtTheBase(t *testing.T) {
	t.Parallel()
	s := &retargetServer{base: "feat/parent"}
	c := s.start(t)

	_, retargetErr := c.RetargetPullRequest(t.Context(), "alrayyes", "a", 5, "main")
	require.NoError(t, retargetErr)

	patches := s.patchesSeen()
	require.Len(t, patches, 1)
	assert.Equal(t, "main", patches[0]["base"])
	assert.NotContains(t, patches[0], "state")
}

func TestRetargetPullRequest_AGitHubRefusalIsAClientError(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPatch {
			w.WriteHeader(http.StatusUnprocessableEntity)

			return
		}
		writeJSON(t, w, map[string]any{"number": 5, "base": map[string]any{"ref": "feat/parent"}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	_, err := github.NewClient("test-token", "", srv.URL).RetargetPullRequest(t.Context(), "alrayyes", "a", 5, "main")

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorUnknown, clientErr.Kind)
}
