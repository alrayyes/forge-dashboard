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
		"/help/connect-github":        {http.StatusOK, "<title>Connect GitHub"},
		"/help/connect-github/":       {http.StatusNotFound, "Page not found"},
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

// A Help picture is a WebP the build copies from docs/pictures into the
// binary, so it loads from the server itself, with no session, under the
// CSP's img-src 'self'. Both themes' files are served.
func TestStaticPages_HelpPictures(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)

	for _, path := range []string{
		"/help/pictures/behind-main.webp",
		"/help/pictures/behind-main-dark.webp",
	} {
		t.Run(path, func(t *testing.T) {
			t.Parallel()

			resp, err := testClient(t).Get(srv.URL + path) //nolint:noctx // test against a local server
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()
			body, err := io.ReadAll(resp.Body)
			require.NoError(t, err)

			assert.Equal(t, http.StatusOK, resp.StatusCode)
			assert.Equal(t, "image/webp", resp.Header.Get("Content-Type"))
			assert.Contains(t, resp.Header.Get("Content-Security-Policy"), "img-src 'self'")
			assert.Equal(t, "RIFF", string(body[:4]), "a WebP starts with RIFF")
			assert.Equal(t, "WEBP", string(body[8:12]))
		})
	}

	t.Run("a picture that is not there is a 404", func(t *testing.T) {
		t.Parallel()

		resp, err := testClient(t).Get(srv.URL + "/help/pictures/none.webp") //nolint:noctx // test against a local server
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()

		assert.Equal(t, http.StatusNotFound, resp.StatusCode)
	})
}
