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

func TestListRepos_ALaterPageFailingAnswersTheReposReadSoFar(t *testing.T) {
	t.Parallel()

	const path = "/api/v1/user/repos"
	mux := http.NewServeMux()
	var url string
	mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") == "2" {
			w.WriteHeader(http.StatusInternalServerError)

			return
		}
		w.Header().Set("Link", "<"+url+path+`?page=2>; rel="next"`)
		writeJSON(t, w, []map[string]any{
			{"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"}, "permissions": map[string]bool{"push": true}},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	url = srv.URL

	repos, err := forgejo.NewClient(srv.URL, "test-token").ListRepos(t.Context())

	var partial *dashboard.PartialListError
	require.ErrorAs(t, err, &partial)
	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	require.Len(t, repos, 1)
	assert.Equal(t, "alrayyes/a", repos[0].FullName)
}
