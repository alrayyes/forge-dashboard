package api_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/imagecache"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func diskCacheDeps(dir string) func(*api.Deps) {
	return func(d *api.Deps) {
		d.ImageCacheTTL = 20 * time.Millisecond // the memory tier forgets almost at once
		d.ImageDiskCache = imagecache.Open(imagecache.Config{Dir: dir, MaxBytes: 1 << 20, TTL: 24 * time.Hour})
	}
}

func cachedFiles(t *testing.T, dir string) []string {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(dir, "*.img"))
	require.NoError(t, err)

	return files
}

var thumb320 = url.Values{"width": {"320"}}

func TestImages_ServesAPublicThumbnailFromDiskOnceTheMemoryEntryIsGone(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	g := newGitHubImagesWith(t, "/signed.png", 0, nil, false, diskCacheDeps(dir))

	first := g.get(t, thumb320)
	want, _ := io.ReadAll(first.Body)
	_ = first.Body.Close()
	time.Sleep(60 * time.Millisecond)
	second := g.get(t, thumb320)
	got, _ := io.ReadAll(second.Body)
	_ = second.Body.Close()

	assert.Equal(t, http.StatusOK, second.StatusCode)
	assert.Equal(t, want, got)
	assert.Equal(t, "image/png", second.Header.Get("Content-Type"))
	assert.Len(t, g.imageCalls(), 1, "the second request went to disk, not to the forge")
	assert.Len(t, cachedFiles(t, dir), 1)
}

func TestImages_KeepsNothingOnDiskForAnImageReadThroughAnAccountsSignedAddress(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	g := newGitHubImagesWith(t, "/signed.png", 0, nil, false, diskCacheDeps(dir))
	q := url.Values{"width": {"320"}, "fullName": {"octo/repo"}, "number": {"7"}}

	for range 2 {
		resp := g.get(t, q)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusOK, resp.StatusCode)
		time.Sleep(60 * time.Millisecond)
	}

	assert.Empty(t, cachedFiles(t, dir), "a private image is never written")
}

func TestImages_ACallerWithoutAccessGetsTheSameRefusalAsWithoutTheCache(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	var allowed atomic.Bool
	allowed.Store(true)
	forge := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !allowed.Load() || r.Header.Get("Authorization") != "token "+imagesToken {
			w.WriteHeader(http.StatusForbidden)

			return
		}
		_, _ = w.Write(imagesPNG)
	}))
	t.Cleanup(forge.Close)
	srv, cookie := imagesServer(t, forge, diskCacheDeps(dir))
	get := func() int {
		q := url.Values{"forge": {"forgejo"}, "url": {forge.URL + "/private.png"}, "width": {"320"}}
		req, err := http.NewRequest(http.MethodGet, srv+"/api/v1/images?"+q.Encode(), nil)
		require.NoError(t, err)
		req.AddCookie(cookie)
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()

		return resp.StatusCode
	}

	require.Equal(t, http.StatusOK, get(), "the linked account reads it")
	assert.Empty(t, cachedFiles(t, dir), "nothing read with the account's token is written")
	allowed.Store(false)
	time.Sleep(60 * time.Millisecond)

	assert.Equal(t, http.StatusForbidden, get(), "once the forge refuses, so do we")
}

func TestImages_ServesAThumbnailWhenTheCacheDirectoryIsUnusable(t *testing.T) {
	t.Parallel()
	file := filepath.Join(t.TempDir(), "afile")
	require.NoError(t, os.WriteFile(file, []byte("x"), 0o600))
	g := newGitHubImagesWith(t, "/signed.png", 0, nil, false, diskCacheDeps(filepath.Join(file, "cache")))

	resp := g.get(t, thumb320)
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
}
