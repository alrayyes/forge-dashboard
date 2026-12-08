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

	for name, tc := range map[string]struct{ path, token, username string }{
		"with a token": {"/api/v1/user/repos", "test-token", ""},
		"public":       {"/api/v1/users/alrayyes/repos", "", "alrayyes"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			var url string
			mux.HandleFunc(tc.path, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Query().Get("page") == "2" {
					w.WriteHeader(http.StatusInternalServerError)

					return
				}
				w.Header().Set("Link", "<"+url+tc.path+`?page=2>; rel="next"`)
				writeJSON(t, w, []map[string]any{
					{"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"}, "permissions": map[string]bool{"push": true}},
				})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()
			url = srv.URL

			repos, err := forgejo.NewClient(srv.URL, tc.token, tc.username).ListRepos(t.Context())

			var partial *dashboard.PartialListError
			require.ErrorAs(t, err, &partial)
			var clientErr *dashboard.ClientError
			require.ErrorAs(t, err, &clientErr)
			require.Len(t, repos, 1)
			assert.Equal(t, "alrayyes/a", repos[0].FullName)
		})
	}
}
