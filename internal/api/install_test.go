package api_test

import (
	"encoding/json"
	"image/png"
	"io"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// What a phone asks for to install the app (#6846). None of it may need a
// session: browsers fetch the manifest without credentials.

type manifestImage struct {
	Src        string `json:"src"`
	Sizes      string `json:"sizes"`
	Type       string `json:"type"`
	Purpose    string `json:"purpose"`
	FormFactor string `json:"form_factor"`
}

type webManifest struct {
	ID              string          `json:"id"`
	Name            string          `json:"name"`
	StartURL        string          `json:"start_url"`
	Scope           string          `json:"scope"`
	Display         string          `json:"display"`
	ThemeColor      string          `json:"theme_color"`
	BackgroundColor string          `json:"background_color"`
	Icons           []manifestImage `json:"icons"`
	Screenshots     []manifestImage `json:"screenshots"`
	Shortcuts       []struct {
		Name string `json:"name"`
		URL  string `json:"url"`
	} `json:"shortcuts"`
}

// anonymous asks with no cookie and no token, and follows no redirect, so a
// route that bounces to the login page fails rather than returning it.
func anonymous(t *testing.T, url string) *http.Response {
	t.Helper()

	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	req, err := http.NewRequest(http.MethodGet, url, nil)
	require.NoError(t, err)
	resp, err := client.Do(req)
	require.NoError(t, err)

	return resp
}

// assertImage checks an image the manifest or a head tag names: served to
// anyone, revalidated, and the PNG size it claims.
func assertImage(t *testing.T, base, src string, width, height int) {
	t.Helper()

	resp := anonymous(t, base+src)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode, src)
	assert.Equal(t, "image/png", resp.Header.Get("Content-Type"), src)
	assert.Equal(t, "no-cache", resp.Header.Get("Cache-Control"), src)
	assert.NotEmpty(t, resp.Header.Get("ETag"), src)

	config, err := png.DecodeConfig(resp.Body)
	require.NoError(t, err, src)
	assert.Equal(t, [2]int{width, height}, [2]int{config.Width, config.Height}, src)
}

func fetchManifest(t *testing.T, base string) webManifest {
	t.Helper()

	resp := anonymous(t, base+"/manifest.webmanifest")
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, "application/manifest+json", resp.Header.Get("Content-Type"))
	assert.Equal(t, "no-cache", resp.Header.Get("Cache-Control"))
	assert.NotEmpty(t, resp.Header.Get("ETag"))
	// The policy only limits images, so a same-origin manifest is allowed. A
	// default-src added later would need manifest-src beside it.
	assert.Equal(t, "img-src 'self'", resp.Header.Get("Content-Security-Policy"))

	var manifest webManifest
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&manifest))

	return manifest
}

func TestInstall_ManifestIsPublicAndDescribesTheApp(t *testing.T) {
	t.Parallel()

	manifest := fetchManifest(t, newTestServer(t).URL)

	assert.Equal(t, "Forge Board", manifest.Name)
	assert.Equal(t, "/", manifest.ID)
	assert.Equal(t, "/", manifest.StartURL)
	assert.Equal(t, "/", manifest.Scope)
	assert.Equal(t, "standalone", manifest.Display)
	assert.NotEmpty(t, manifest.ThemeColor)
	assert.NotEmpty(t, manifest.BackgroundColor)

	shortcuts := map[string]string{}
	for _, shortcut := range manifest.Shortcuts {
		shortcuts[shortcut.Name] = shortcut.URL
	}
	assert.Equal(t, map[string]string{
		"Pull requests": "/pull-requests.html",
		"Branches":      "/",
		"Issues":        "/issues.html",
	}, shortcuts)
}

// The notifications worker (#8043). A browser refuses a worker script with a
// non-JavaScript type, and checks it for a new version on its own, so it must
// be revalidated rather than kept.
func TestInstall_ServiceWorkerIsPublicJavaScriptAndRevalidated(t *testing.T) {
	t.Parallel()

	resp := anonymous(t, newTestServer(t).URL+"/sw.js")
	defer func() { _ = resp.Body.Close() }()

	require.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Contains(t, resp.Header.Get("Content-Type"), "javascript")
	assert.Equal(t, "no-cache", resp.Header.Get("Cache-Control"))
	assert.NotEmpty(t, resp.Header.Get("ETag"))
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	assert.Contains(t, string(body), "notificationclick")
}

func TestInstall_IconsAndScreenshotsArePublic(t *testing.T) {
	t.Parallel()

	base := newTestServer(t).URL
	manifest := fetchManifest(t, base)

	var icons []string
	for _, icon := range manifest.Icons {
		icons = append(icons, icon.Sizes+" "+icon.Purpose)
		var size int
		switch icon.Sizes {
		case "192x192":
			size = 192
		case "512x512":
			size = 512
		}
		assertImage(t, base, icon.Src, size, size)
	}
	assert.ElementsMatch(t, []string{"192x192 any", "512x512 any", "512x512 maskable"}, icons)

	sizes := map[string][2]int{"narrow": {780, 1688}, "wide": {1280, 800}}
	var forms []string
	for _, shot := range manifest.Screenshots {
		forms = append(forms, shot.FormFactor)
		size := sizes[shot.FormFactor]
		assertImage(t, base, shot.Src, size[0], size[1])
	}
	assert.ElementsMatch(t, []string{"narrow", "wide"}, forms)

	assertImage(t, base, "/icons/apple-touch-icon.png", 180, 180)
}
