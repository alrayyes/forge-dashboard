package api_test

import (
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// getThumb asks for link as a 320 pixel thumbnail of an item of fullName.
func (p *privateRaw) getThumb(t *testing.T, link, fullName string) int {
	t.Helper()
	q := url.Values{"forge": {"github"}, "url": {link}, "fullName": {fullName}, "number": {"7"}, "width": {"320"}}
	req, err := http.NewRequest(http.MethodGet, p.srv+"/api/v1/images?"+q.Encode(), nil)
	require.NoError(t, err)
	req.AddCookie(p.cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()

	return resp.StatusCode
}

// A private repository's image is read with the account's token. It is never
// written to the disk tier, so once the account loses access the next caller
// is refused instead of being handed the file from disk (#8273).
func TestImages_APrivateRepositoryFileIsNeverKeptOnDisk(t *testing.T) {
	t.Parallel()
	for name, link := range map[string]func(*privateRaw) string{
		"repository file address": func(p *privateRaw) string { return p.blob("blob", "docs/a.png", "?raw=true") },
		"private raw fallback":    func(p *privateRaw) string { return p.link("docs/a.png") },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			p := newPrivateRaw(t, false, imagesPNG, 0, diskCacheDeps(dir))

			require.Equal(t, http.StatusOK, p.getThumb(t, link(p), "octo/repo"), "the account reads it")
			assert.Empty(t, cachedFiles(t, dir), "nothing read with the account's token is written")
			p.denied.Store(true)
			time.Sleep(60 * time.Millisecond)

			assert.Equal(t, http.StatusNotFound, p.getThumb(t, link(p), "octo/repo"), "once the account is refused, so is the next caller")
		})
	}
}
