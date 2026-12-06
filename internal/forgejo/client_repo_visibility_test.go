package forgejo_test

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestListRepos_PayloadWithoutTheInternalField_ReadsAsPublic(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/user/repos", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{{
			"full_name": "alrayyes/a", "name": "a",
			"owner":       map[string]any{"login": "alrayyes"},
			"permissions": map[string]bool{"push": true},
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	repos, err := forgejo.NewClient(srv.URL, "test-token", "").ListRepos(t.Context())

	require.NoError(t, err)
	require.Len(t, repos, 1)
	assert.Equal(t, dashboard.VisibilityPublic, repos[0].Visibility)
}

func TestListRepos_CarriesVisibilityFromThePrivateAndInternalFlags(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		flags map[string]any
		want  dashboard.Visibility
	}{
		"public":   {map[string]any{"private": false, "internal": false}, dashboard.VisibilityPublic},
		"private":  {map[string]any{"private": true, "internal": false}, dashboard.VisibilityPrivate},
		"internal": {map[string]any{"private": false, "internal": true}, dashboard.VisibilityInternal},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/api/v1/user/repos", func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Query().Get("page") != "1" {
					writeJSON(t, w, []map[string]any{})

					return
				}
				repo := map[string]any{
					"full_name": "alrayyes/a", "name": "a",
					"owner":       map[string]any{"login": "alrayyes"},
					"permissions": map[string]bool{"push": true},
				}
				maps.Copy(repo, tc.flags)
				writeJSON(t, w, []map[string]any{repo})
			})
			srv := httptest.NewServer(mux)
			t.Cleanup(srv.Close)

			repos, err := forgejo.NewClient(srv.URL, "test-token", "").ListRepos(t.Context())

			require.NoError(t, err)
			require.Len(t, repos, 1)
			assert.Equal(t, tc.want, repos[0].Visibility)
		})
	}
}
