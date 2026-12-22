package api

import (
	"context"
	"net/url"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/imagecache"
	"github.com/alrayyes/forge-dashboard/internal/imageproxy"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// diskLimits builds a memory tier with a fresh, empty memory over the same
// disk directory, which is what a restart or an expired memory entry looks like.
func diskLimits(t *testing.T, dir string, now func() time.Time) *imageLimits {
	t.Helper()
	disk := imagecache.Open(imagecache.Config{Dir: dir, MaxBytes: 1 << 20, TTL: 24 * time.Hour, Now: now})

	return newImageLimits(Deps{ImageConcurrency: 1, ImageQueueWait: time.Second, ImageDiskCache: disk})
}

func loadWidth(l *imageLimits, width string, fetch func(context.Context, imageKind) (imageproxy.Image, error)) (imageproxy.Image, error) {
	q := url.Values{"forge": {"github"}}
	if width != "" {
		q.Set("width", width)
	}

	return l.load(context.Background(), q, "https://x/a.png", fetch)
}

type countingFetch struct {
	calls atomic.Int32
	img   imageproxy.Image
}

func (f *countingFetch) fetch(context.Context, imageKind) (imageproxy.Image, error) {
	f.calls.Add(1)

	return f.img, nil
}

func TestImageLimits_ADiskHitCostsNoFetchAndNoResize(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	src := &countingFetch{img: imageproxy.Image{ContentType: "image/png", Data: []byte("thumb")}}

	first, err := loadWidth(diskLimits(t, dir, time.Now), "320", src.fetch)
	require.NoError(t, err)
	// A new memory tier, as after the memory entry expired or a restart.
	second, err := loadWidth(diskLimits(t, dir, time.Now), "320", src.fetch)
	require.NoError(t, err)

	assert.Equal(t, int32(1), src.calls.Load(), "the second request neither fetched nor resized")
	assert.Equal(t, first, second)
}

func TestImageLimits_AnotherWidthIsAnotherDiskEntry(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	src := &countingFetch{img: imageproxy.Image{ContentType: "image/png", Data: []byte("thumb")}}

	_, _ = loadWidth(diskLimits(t, dir, time.Now), "320", src.fetch)
	_, _ = loadWidth(diskLimits(t, dir, time.Now), "640", src.fetch)

	assert.Equal(t, int32(2), src.calls.Load())
}

func TestImageLimits_AnOriginalIsNotKeptOnDisk(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	src := &countingFetch{img: imageproxy.Image{ContentType: "image/png", Data: []byte("whole")}}

	_, _ = loadWidth(diskLimits(t, dir, time.Now), "", src.fetch)
	_, _ = loadWidth(diskLimits(t, dir, time.Now), "", src.fetch)

	assert.Equal(t, int32(2), src.calls.Load())
	assert.Empty(t, imageFiles(t, dir))
}

func TestImageLimits_AnImageReadWithCredentialsIsNeverKeptOnDisk(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	src := &countingFetch{img: imageproxy.Image{ContentType: "image/png", Data: []byte("private"), Credentialed: true}}

	_, _ = loadWidth(diskLimits(t, dir, time.Now), "320", src.fetch)
	_, _ = loadWidth(diskLimits(t, dir, time.Now), "320", src.fetch)

	assert.Equal(t, int32(2), src.calls.Load(), "each request asks the forge again")
	assert.Empty(t, imageFiles(t, dir))
}

func TestImageLimits_AnExpiredDiskEntryIsFetchedAgain(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	var offset atomic.Int64
	now := func() time.Time { return time.Now().Add(time.Duration(offset.Load())) }
	src := &countingFetch{img: imageproxy.Image{ContentType: "image/png", Data: []byte("thumb")}}

	_, _ = loadWidth(diskLimits(t, dir, now), "320", src.fetch)
	offset.Store(int64(25 * time.Hour))
	_, _ = loadWidth(diskLimits(t, dir, now), "320", src.fetch)

	assert.Equal(t, int32(2), src.calls.Load(), "a changed source is not served past the disk entry's expiry")
}

func TestImageLimits_AnUnusableDiskDirectoryStillServes(t *testing.T) {
	t.Parallel()
	file := filepath.Join(t.TempDir(), "afile")
	require.NoError(t, os.WriteFile(file, []byte("x"), 0o600))
	src := &countingFetch{img: imageproxy.Image{ContentType: "image/png", Data: []byte("thumb")}}

	img, err := loadWidth(diskLimits(t, filepath.Join(file, "cache"), time.Now), "320", src.fetch)

	require.NoError(t, err)
	assert.Equal(t, []byte("thumb"), img.Data)
}

func TestImageLimits_WithNoDiskTierItBehavesAsBefore(t *testing.T) {
	t.Parallel()
	l := newImageLimits(Deps{ImageConcurrency: 1, ImageQueueWait: time.Second})
	src := &countingFetch{img: imageproxy.Image{ContentType: "image/png", Data: []byte("thumb")}}

	_, err := loadWidth(l, "320", src.fetch)
	_, _ = loadWidth(l, "320", src.fetch)

	require.NoError(t, err)
	assert.Equal(t, int32(1), src.calls.Load(), "the memory tier still answers the repeat")
}

func imageFiles(t *testing.T, dir string) []string {
	t.Helper()
	names, err := filepath.Glob(filepath.Join(dir, "*"))
	require.NoError(t, err)

	return names
}
