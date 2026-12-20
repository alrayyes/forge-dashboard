package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestListRepos_CarriesTheStarAndForkCounts(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/user/repos", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{{
			"full_name": "alrayyes/a", "name": "a", "owner": map[string]any{"login": "alrayyes"},
			"permissions": map[string]bool{"push": true}, "stars_count": 1200, "forks_count": 86,
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	repos, err := forgejo.NewClient(srv.URL, "test-token", "").ListRepos(t.Context())

	require.NoError(t, err)
	require.Len(t, repos, 1)
	assert.Equal(t, [2]int{1200, 86}, [2]int{repos[0].Stars, repos[0].Forks})
}
