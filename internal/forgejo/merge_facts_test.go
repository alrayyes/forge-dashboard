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

// The merge the app sends takes the repo's default style and never asks for
// the branch to be deleted, and Forgejo's API merge deletes it only when asked.
func TestListRepos_SaysHowTheAppSMergeWillMerge(t *testing.T) {
	t.Parallel()

	cases := map[string]dashboard.MergeMethod{
		"merge":             dashboard.MergeMethodMerge,
		"rebase":            dashboard.MergeMethodRebase,
		"rebase-merge":      dashboard.MergeMethodRebaseMerge,
		"squash":            dashboard.MergeMethodSquash,
		"fast-forward-only": dashboard.MergeMethodFastForwardOnly,
		"":                  "",
		"something-new":     "",
	}
	for style, want := range cases {
		t.Run(style, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/api/v1/user/repos", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, []map[string]any{{
					"name": "a", "full_name": "alrayyes/a",
					"owner":                             map[string]any{"login": "alrayyes"},
					"permissions":                       map[string]any{"push": true},
					"default_merge_style":               style,
					"default_delete_branch_after_merge": true,
				}})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			repos, err := forgejo.NewClient(srv.URL, "test-token", "").ListRepos(t.Context())

			require.NoError(t, err)
			require.Len(t, repos, 1)
			assert.Equal(t, want, repos[0].MergeMethod)
			assert.Equal(t, new(false), repos[0].MergeDeletesBranch)
		})
	}
}
