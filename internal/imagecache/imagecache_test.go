package imagecache

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.t
}

func (c *clock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

type warnings struct {
	mu   sync.Mutex
	msgs []string
}

func (w *warnings) warn(msg string, _ error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.msgs = append(w.msgs, msg)
}

func (w *warnings) count() int {
	w.mu.Lock()
	defer w.mu.Unlock()

	return len(w.msgs)
}

func open(t *testing.T, dir string, maxBytes int64) (*Cache, *clock, *warnings) {
	t.Helper()
	clk := &clock{t: time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)}
	w := &warnings{}
	c := Open(Config{Dir: dir, MaxBytes: maxBytes, TTL: 24 * time.Hour, Now: clk.now, Warn: w.warn})

	return c, clk, w
}

func key(u string) Key { return Key{Forge: "github", URL: u, Width: "320"} }

func has(c *Cache, k Key) bool {
	_, err := os.Stat(filepath.Join(c.dir, k.fileName()))

	return err == nil
}

func dirFiles(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.Name())
	}

	return names
}

func TestCache_StoresAndServesWhatWasPut(t *testing.T) {
	t.Parallel()
	c, _, _ := open(t, t.TempDir(), 1<<20)

	_, _, ok := c.Get(key("a"))
	require.False(t, ok)
	c.Put(key("a"), "image/png", []byte("bytes"))
	ct, data, ok := c.Get(key("a"))

	require.True(t, ok)
	assert.Equal(t, "image/png", ct)
	assert.Equal(t, []byte("bytes"), data)
	s := c.Stats()
	assert.Equal(t, uint64(1), s.Hits)
	assert.Equal(t, uint64(1), s.Misses)
	assert.Equal(t, 1, s.Entries)
	assert.Positive(t, s.Bytes)
}

func TestCache_EveryPartOfTheKeyMakesItsOwnEntry(t *testing.T) {
	t.Parallel()
	base := Key{Forge: "github", Kind: "avatar", URL: "https://x/a", Width: "320"}
	variants := map[string]Key{
		"forge": {Forge: "forgejo", Kind: "avatar", URL: "https://x/a", Width: "320"},
		"kind":  {Forge: "github", Kind: "", URL: "https://x/a", Width: "320"},
		"url":   {Forge: "github", Kind: "avatar", URL: "https://x/b", Width: "320"},
		"width": {Forge: "github", Kind: "avatar", URL: "https://x/a", Width: "640"},
		// Fields that would collide if they were joined without a length.
		"shifted": {Forge: "githuba", Kind: "vatar", URL: "https://x/a", Width: "320"},
	}
	for name, k := range variants {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c, _, _ := open(t, t.TempDir(), 1<<20)
			c.Put(base, "image/png", []byte("base"))

			_, _, ok := c.Get(k)

			assert.False(t, ok, "a changed %s must not find the old entry", name)
			assert.NotEqual(t, base.fileName(), k.fileName())
		})
	}
}

func TestCache_FileNameIsAHashNeverTheRequest(t *testing.T) {
	t.Parallel()
	k := Key{Forge: "github", URL: "../../etc/passwd", Width: "320"}

	name := k.fileName()

	assert.Regexp(t, `^[0-9a-f]{64}\.img$`, name)
	assert.NotContains(t, name, "passwd")
}

func TestCache_DoesNotServeAnEntryPastItsExpiry(t *testing.T) {
	t.Parallel()
	c, clk, _ := open(t, t.TempDir(), 1<<20)
	c.Put(key("a"), "image/png", []byte("old"))

	clk.advance(24*time.Hour - time.Second)
	_, _, fresh := c.Get(key("a"))
	clk.advance(2 * time.Second)
	_, _, stale := c.Get(key("a"))

	assert.True(t, fresh)
	assert.False(t, stale, "past the TTL the source is fetched again")
	assert.False(t, has(c, key("a")), "the expired file is removed")
	assert.Equal(t, 0, c.Stats().Entries)
}

func TestCache_ExpiryIsKeptAcrossARestart(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	c, clk, _ := open(t, dir, 1<<20)
	c.Put(key("a"), "image/png", []byte("old"))
	clk.advance(25 * time.Hour)

	again := Open(Config{Dir: dir, MaxBytes: 1 << 20, TTL: 24 * time.Hour, Now: clk.now})
	_, _, ok := again.Get(key("a"))

	assert.False(t, ok)
}

func TestCache_EvictsTheLeastRecentlyUsedToStayUnderTheCap(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	probe, _, _ := open(t, dir, 1<<20)
	payload := make([]byte, 400)
	probe.Put(key("probe"), "image/png", payload)
	one := probe.Stats().Bytes
	require.NoError(t, os.Remove(filepath.Join(dir, key("probe").fileName())))

	c, _, _ := open(t, t.TempDir(), 3*one+one/2) // room for three
	for _, u := range []string{"a", "b", "c"} {
		c.Put(key(u), "image/png", payload)
	}
	_, _, ok := c.Get(key("a")) // a is now the most recent; b the least
	require.True(t, ok)
	c.Put(key("d"), "image/png", payload)

	assert.True(t, has(c, key("a")), "a was used lately")
	assert.False(t, has(c, key("b")), "b was the least recently used")
	assert.True(t, has(c, key("c")))
	assert.True(t, has(c, key("d")))
	assert.LessOrEqual(t, c.Stats().Bytes, c.Stats().MaxBytes)
	assert.Equal(t, 3, c.Stats().Entries)
}

func TestCache_EvictsSeveralToFitOneBigEntry(t *testing.T) {
	t.Parallel()
	c, _, _ := open(t, t.TempDir(), 1000)
	for _, u := range []string{"a", "b", "c"} {
		c.Put(key(u), "image/png", make([]byte, 200))
	}

	c.Put(key("big"), "image/png", make([]byte, 700))

	assert.True(t, has(c, key("big")))
	assert.False(t, has(c, key("a")))
	assert.False(t, has(c, key("b")))
	assert.LessOrEqual(t, c.Stats().Bytes, int64(1000))
}

func TestCache_SkipsAnEntryBiggerThanTheWholeCap(t *testing.T) {
	t.Parallel()
	c, _, _ := open(t, t.TempDir(), 1000)
	c.Put(key("a"), "image/png", make([]byte, 100))

	c.Put(key("huge"), "image/png", make([]byte, 5000))

	assert.False(t, has(c, key("huge")))
	assert.True(t, has(c, key("a")), "what was held stays")
}

func TestCache_ReplacingAKeyCountsItsBytesOnce(t *testing.T) {
	t.Parallel()
	c, _, _ := open(t, t.TempDir(), 1<<20)
	c.Put(key("a"), "image/png", make([]byte, 100))
	first := c.Stats().Bytes

	c.Put(key("a"), "image/png", make([]byte, 100))

	assert.Equal(t, first, c.Stats().Bytes)
	assert.Equal(t, 1, c.Stats().Entries)
}

func TestCache_WritesAtomicallyAndLeavesNoTempFile(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	c, _, _ := open(t, dir, 1<<20)

	c.Put(key("a"), "image/png", []byte("x"))

	assert.Equal(t, []string{key("a").fileName()}, dirFiles(t, dir))
	info, err := os.Stat(filepath.Join(dir, key("a").fileName()))
	require.NoError(t, err)
	assert.Equal(t, os.FileMode(0o600), info.Mode().Perm())
}

func TestCache_OpenRemovesATempFileAWriteLeftBehind(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	stale := filepath.Join(dir, "w-123.tmp")
	require.NoError(t, os.WriteFile(stale, []byte("half"), 0o600))

	open(t, dir, 1<<20)

	assert.NoFileExists(t, stale)
}

func TestCache_NeverTouchesAFileItDidNotWrite(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	foreign := filepath.Join(dir, "notes.txt")
	require.NoError(t, os.WriteFile(foreign, []byte("mine"), 0o600))
	c, _, _ := open(t, dir, 300)

	for _, u := range []string{"a", "b", "c", "d"} {
		c.Put(key(u), "image/png", make([]byte, 200))
	}

	assert.FileExists(t, foreign)
	assert.Equal(t, 1, c.Stats().Entries, "only its own files count")
}

func TestCache_ReopeningFindsTheEntriesAndKeepsTheOrder(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	c, _, _ := open(t, dir, 1<<20)
	c.Put(key("a"), "image/png", make([]byte, 200))
	c.Put(key("b"), "image/png", make([]byte, 200))
	old := time.Now().Add(-time.Hour)
	require.NoError(t, os.Chtimes(filepath.Join(dir, key("a").fileName()), old, old))
	size := c.Stats().Bytes

	again, _, _ := open(t, dir, size/2+size/4) // room for one
	// open evicted down to the cap: the older file went.

	assert.False(t, has(again, key("a")))
	assert.True(t, has(again, key("b")))
	_, _, ok := again.Get(key("b"))
	assert.True(t, ok)
}

func TestCache_ACorruptFileIsAMissAndIsRemoved(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	c, _, _ := open(t, dir, 1<<20)
	c.Put(key("a"), "image/png", []byte("fine"))
	require.NoError(t, os.WriteFile(filepath.Join(dir, key("a").fileName()), []byte("garbage"), 0o600))

	_, _, ok := c.Get(key("a"))

	assert.False(t, ok)
	assert.False(t, has(c, key("a")))
}

func TestCache_AMissingDirectoryIsCreated(t *testing.T) {
	t.Parallel()
	dir := filepath.Join(t.TempDir(), "a", "b")

	c, _, w := open(t, dir, 1<<20)
	c.Put(key("a"), "image/png", []byte("x"))

	assert.True(t, c.Stats().Enabled)
	assert.True(t, has(c, key("a")))
	assert.Zero(t, w.count())
}

func TestCache_AnUnusableDirectoryDisablesItWithOneWarning(t *testing.T) {
	t.Parallel()
	file := filepath.Join(t.TempDir(), "afile")
	require.NoError(t, os.WriteFile(file, []byte("x"), 0o600))

	c, _, w := open(t, filepath.Join(file, "cache"), 1<<20)
	c.Put(key("a"), "image/png", []byte("x"))
	_, _, ok := c.Get(key("a"))

	assert.False(t, ok)
	assert.False(t, c.Stats().Enabled)
	assert.Equal(t, 1, w.count())
}

func TestCache_ARefusingDirectoryDisablesIt(t *testing.T) {
	t.Parallel()
	if os.Getuid() == 0 {
		t.Skip("root can write anywhere")
	}
	dir := filepath.Join(t.TempDir(), "ro")
	require.NoError(t, os.Mkdir(dir, 0o500))

	c, _, w := open(t, dir, 1<<20)
	c.Put(key("a"), "image/png", []byte("x"))

	assert.False(t, c.Stats().Enabled)
	assert.Equal(t, 1, w.count())
}

func TestCache_ADirectoryLostLaterWarnsOnceAndKeepsServing(t *testing.T) {
	t.Parallel()
	parent := t.TempDir()
	dir := filepath.Join(parent, "cache")
	c, _, w := open(t, dir, 1<<20)
	require.NoError(t, os.RemoveAll(dir))
	require.NoError(t, os.WriteFile(dir, []byte("a file now"), 0o600))

	for _, u := range []string{"a", "b", "c"} {
		c.Put(key(u), "image/png", []byte("x"))
	}
	_, _, ok := c.Get(key("a"))

	assert.False(t, ok)
	assert.Equal(t, 1, w.count(), "one warning however many writes fail")
}

func TestCache_NoDirectoryMeansOff(t *testing.T) {
	t.Parallel()
	w := &warnings{}

	c := Open(Config{Dir: "", MaxBytes: 1 << 20, Warn: w.warn})
	c.Put(key("a"), "image/png", []byte("x"))
	_, _, ok := c.Get(key("a"))

	assert.False(t, ok)
	assert.False(t, c.Stats().Enabled)
	assert.Zero(t, w.count(), "off on purpose is not a warning")
}

func TestCache_ANilCacheIsOff(t *testing.T) {
	t.Parallel()
	var c *Cache

	c.Put(key("a"), "image/png", []byte("x"))
	_, _, ok := c.Get(key("a"))

	assert.False(t, ok)
	assert.Empty(t, c.DiskCaches())
}

func TestCache_ReportsItselfAsADiskCache(t *testing.T) {
	t.Parallel()
	c, _, _ := open(t, t.TempDir(), 5000)
	c.Put(key("a"), "image/png", []byte("x"))
	_, _, _ = c.Get(key("a"))
	_, _, _ = c.Get(key("zz"))

	got := c.DiskCaches()

	require.Len(t, got, 1)
	assert.Equal(t, "thumbnails", got[0].Name)
	assert.True(t, got[0].Enabled)
	assert.Equal(t, 1, got[0].Entries)
	assert.EqualValues(t, 5000, got[0].MaxBytes)
	assert.EqualValues(t, 1, got[0].Hits)
	assert.EqualValues(t, 1, got[0].Misses)
}

func TestCache_ConcurrentUseStaysInsideTheCap(t *testing.T) {
	t.Parallel()
	c, _, _ := open(t, t.TempDir(), 4000)
	var wg sync.WaitGroup
	for i := range 16 {
		wg.Go(func() {
			for j := range 40 {
				k := key(strings.Repeat("x", i%4) + string(rune('a'+j%10)))
				c.Put(k, "image/png", make([]byte, 150))
				c.Get(k)
			}
		})
	}
	wg.Wait()

	assert.LessOrEqual(t, c.Stats().Bytes, int64(4000))
	for _, n := range dirFiles(t, c.dir) {
		assert.True(t, strings.HasSuffix(n, ".img"), "no temp file left: %s", n)
	}
}
