package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestListOpenPullRequests_ReadsTheCommitTheBaseBranchIsAt(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{{
			"number": 12, "head": map[string]string{"sha": "cafef00d"},
			"base": map[string]string{"ref": "main", "sha": "abc123"}, "merge_base": "000aaa",
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	prs, err := forgejo.NewClient(srv.URL, "test-token", "").ListOpenPullRequests(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, prs, 1)
	assert.Equal(t, "abc123", prs[0].BaseSHA, "the branch's tip, not where the pull request forked from it")
}
