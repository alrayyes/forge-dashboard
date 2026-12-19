package api_test

import (
	"io"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// blobLink is a repository file's page address, the form a ticket embeds a
// committed picture with (#7917).
func (p *privateRaw) blobLink(kind, path string) string {
	return p.base + "/octo/repo/" + kind + "/" + rawSHA + "/" + path
}

func (p *privateRaw) raws() int {
	p.mu.Lock()
	defer p.mu.Unlock()

	return len(p.rawCalls)
}

func TestImages_AFilePageAddressShowsTheFileThroughTheContentsAPI(t *testing.T) {
	t.Parallel()

	for name, link := range map[string]func(*privateRaw) string{
		"blob with raw=true": func(p *privateRaw) string { return p.blobLink("blob", "docs/a%20b.png") + "?raw=true" },
		"blob":               func(p *privateRaw) string { return p.blobLink("blob", "docs/a%20b.png") },
		"raw":                func(p *privateRaw) string { return p.blobLink("raw", "docs/a%20b.png") },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			p := newPrivateRaw(t, false, imagesPNG, 0)

			resp := p.get(t, link(p))
			defer func() { _ = resp.Body.Close() }()
			got, err := io.ReadAll(resp.Body)
			require.NoError(t, err)

			require.Equal(t, http.StatusOK, resp.StatusCode)
			assert.Equal(t, imagesPNG, got)
			calls := p.api()
			require.Len(t, calls, 1)
			assert.Equal(t, "/repos/octo/repo/contents/docs/a%20b.png?ref="+rawSHA, calls[0].uri)
			assert.Equal(t, "Bearer "+githubToken, calls[0].auth)
			assert.Equal(t, 1, p.raws(), "the link is tried as written first, and the API read follows its 404")
		})
	}
}

func TestImages_AFilePageAddressThatLoadsAsWrittenNeedsNoAPICall(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, true, nil, 0)

	resp := p.get(t, p.blobLink("blob", "docs/a.png")+"?raw=true")
	got, err := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	require.NoError(t, err)

	require.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, imagesPNG, got)
	assert.Empty(t, p.api(), "a public file costs no API call")
}

func TestImages_AFilePageAddressThatIsNotAnImageIsRefused(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, []byte("# a readme"), 0)

	resp := p.get(t, p.blobLink("blob", "README.md")+"?raw=true")
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusUnsupportedMediaType, resp.StatusCode)
}

func TestImages_AFilePageAddressTheTokenCannotReadIsNotFound(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, nil, http.StatusNotFound)

	resp := p.get(t, p.blobLink("blob", "docs/a.png")+"?raw=true")
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
}

func TestImages_AFilePageAddressThatCouldEscapeItsRepositoryNeverReachesTheAPI(t *testing.T) {
	t.Parallel()
	p := newPrivateRaw(t, false, imagesPNG, 0)
	bad := map[string]string{
		"dot-dot":         p.blobLink("blob", "docs/../x.png"),
		"encoded dot-dot": p.blobLink("blob", "docs/%2e%2e/x.png"),
		"encoded slash":   p.blobLink("raw", "docs%2Fx.png"),
		"backslash":       p.blobLink("blob", "docs%5Cx.png"),
		"empty segment":   p.blobLink("blob", "docs//x.png"),
	}
	for name, link := range bad {
		resp := p.get(t, link)
		_ = resp.Body.Close()

		assert.Equal(t, http.StatusNotFound, resp.StatusCode, name)
	}

	assert.Empty(t, p.api(), "no escape attempt reaches the API")
}
