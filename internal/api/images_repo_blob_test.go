package api_test

import (
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// getFor asks the proxy for link as an item of the repository fullName.
func (p *privateRaw) getFor(t *testing.T, link, fullName string) *http.Response {
	t.Helper()
	q := url.Values{"forge": {"github"}, "url": {link}, "fullName": {fullName}, "number": {"7"}}
	req, err := http.NewRequest(http.MethodGet, p.srv+"/api/v1/images?"+q.Encode(), nil)
	require.NoError(t, err)
	req.AddCookie(p.cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)

	return resp
}

func (p *privateRaw) blob(kind, path, query string) string {
	return p.base + "/octo/repo/" + kind + "/" + rawSHA + "/" + path + query
}

// A blob or raw address of a repository file answers with a redirect to a
// signed address that needs the viewer's session, so the file is read through
// the contents API with the saved token instead (#7917).
func TestImages_ARepositoryFileAddressIsReadThroughTheContentsAPI(t *testing.T) {
	t.Parallel()
	for name, link := range map[string]func(*privateRaw) string{
		"blob with raw=true": func(p *privateRaw) string { return p.blob("blob", "docs/a%20b.webp", "?raw=true") },
		"raw":                func(p *privateRaw) string { return p.blob("raw", "docs/a%20b.webp", "") },
		"raw with a query":   func(p *privateRaw) string { return p.blob("raw", "docs/a%20b.webp", "?token=SESSIONSECRET") },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			p := newPrivateRaw(t, false, imagesPNG, 0)

			resp := p.getFor(t, link(p), "octo/repo")
			defer func() { _ = resp.Body.Close() }()
			got, err := io.ReadAll(resp.Body)
			require.NoError(t, err)

			require.Equal(t, http.StatusOK, resp.StatusCode)
			assert.Equal(t, imagesPNG, got)
			calls := p.api()
			require.Len(t, calls, 1)
			assert.Equal(t, "/repos/octo/repo/contents/docs/a%20b.webp?ref="+rawSHA, calls[0].uri)
			assert.Equal(t, "Bearer "+githubToken, calls[0].auth)
			assert.Empty(t, calls[0].cookie)
		})
	}
}

// A blob address without raw=true is GitHub's HTML page for the file, not the
// file, so it isn't read.
func TestImages_ABlobAddressWithoutRawTrueIsNotRead(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, imagesPNG, 0)

	resp := p.getFor(t, p.blob("blob", "docs/a.png", ""), "octo/repo")
	_ = resp.Body.Close()

	assert.NotEqual(t, http.StatusOK, resp.StatusCode)
	assert.Empty(t, p.api())
}

func TestImages_ARepositoryFileThatIsNotAnImageIsRefused(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, []byte("# a readme"), 0)

	resp := p.getFor(t, p.blob("blob", "README.md", "?raw=true"), "octo/repo")
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusUnsupportedMediaType, resp.StatusCode)
}

func TestImages_ARepositoryFileTheTokenCannotReadIsNotFound(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, nil, http.StatusNotFound)

	resp := p.getFor(t, p.blob("blob", "docs/a.png", "?raw=true"), "octo/repo")
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

// Only the repository the item belongs to is read, so a body can't make the
// server fetch a file from another repository the token happens to reach.
func TestImages_ARepositoryFileOfAnotherRepositoryIsNotRead(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, imagesPNG, 0)

	for _, fullName := range []string{"octo/other", "other/repo", "", "bad"} {
		resp := p.getFor(t, p.blob("blob", "docs/a.png", "?raw=true"), fullName)
		_ = resp.Body.Close()

		assert.NotEqual(t, http.StatusOK, resp.StatusCode, fullName)
	}

	assert.Empty(t, p.api())
}

func TestImages_ARepositoryFileAddressThatCouldEscapeTheRepositoryNeverReachesTheAPI(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, imagesPNG, 0)
	pre := p.base + "/octo/repo/blob/" + rawSHA + "/"
	bad := map[string]string{
		"dot-dot":         pre + "docs/../x.png?raw=true",
		"encoded dot-dot": pre + "docs/%2e%2e/x.png?raw=true",
		"encoded slash":   pre + "docs%2Fx.png?raw=true",
		"backslash":       pre + "docs%5Cx.png?raw=true",
		"empty segment":   pre + "docs//x.png?raw=true",
		"ref with dots":   p.base + "/octo/repo/blob/a..b/x.png?raw=true",
		"no file":         p.base + "/octo/repo/blob/" + rawSHA + "?raw=true",
		"a userinfo host": strings.Replace(p.base, "http://", "http://user@", 1) + "/octo/repo/blob/" + rawSHA + "/x.png?raw=true",
	}
	for name, link := range bad {
		resp := p.getFor(t, link, "octo/repo")
		_ = resp.Body.Close()

		assert.NotEqual(t, http.StatusOK, resp.StatusCode, name)
	}

	assert.Empty(t, p.api())
}
