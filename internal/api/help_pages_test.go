package api_test

import (
	"io"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Help lives at /help and /help/<doc> and needs no session (#6852). The build
// writes help.html and help/<doc>.html, so without these routes the file server
// would answer /help with a listing of the directory. The pages come from the
// web build, so run `bun run build:web` first or the files are not there. An
// old address that has a page, or whose replacements are written, still opens
// something; only an unknown slug is a 404.
func TestStaticPages_Help(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)

	for path, want := range map[string]struct {
		status int
		body   string
	}{
		"/help":                       {http.StatusOK, "<title>Help"},
		"/help/":                      {http.StatusOK, "<title>Help"},
		"/help/accounts":              {http.StatusOK, "<title>Accounts"},
		"/help/accounts/":             {http.StatusNotFound, "Page not found"},
		"/help/pull-request-actions":  {http.StatusOK, "<title>Pull request actions"},
		"/help/why-cant-i-merge-this": {http.StatusOK, "<title>Why can"},
		"/help/no-such-page":          {http.StatusNotFound, "Page not found"},
	} {
		t.Run(path, func(t *testing.T) {
			t.Parallel()

			resp, err := testClient(t).Get(srv.URL + path) //nolint:noctx // test against a local server
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()
			body, err := io.ReadAll(resp.Body)
			require.NoError(t, err)

			assert.Equal(t, want.status, resp.StatusCode)
			assert.Contains(t, string(body), want.body)
		})
	}
}
