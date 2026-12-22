// Package imagecache keeps resized thumbnails in a directory on disk, behind
// the server's in-memory image cache, so the same image is not downloaded and
// scaled again after a restart or once the memory entry is gone.
//
// It is only ever a shortcut. Every failure, a missing or unwritable
// directory, a full disk, a damaged file, ends as a miss or a skipped write,
// never as an error for the caller, and says so once in the log.
package imagecache

import (
	"container/list"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/memstats"
)

const (
	// keyVersion changes every file name, so a change to how thumbnails are
	// made can retire the old ones by bumping it.
	keyVersion = "thumb1"
	finalExt   = ".img"
	tempPrefix = "w-"
	tempExt    = ".tmp"
	magic      = "FDIMG1"
	cacheName  = "thumbnails"
)

// ourFile matches the files this package writes and nothing else, so a
// directory shared with other files is never cleaned of them.
var ourFile = regexp.MustCompile(`^[0-9a-f]{64}\.img$`)

// Key says which thumbnail a file holds. The file name is a hash of all four
// parts and the source address is one of them, so a changed source is a new
// file, and nothing a request says ever becomes part of a path.
type Key struct {
	Forge string
	Kind  string
	URL   string
	Width string
}

func (k Key) fileName() string {
	h := sha256.New()
	for _, part := range []string{keyVersion, k.Forge, k.Kind, k.URL, k.Width} {
		var n [8]byte
		binary.BigEndian.PutUint64(n[:], uint64(len(part)))
		h.Write(n[:])
		h.Write([]byte(part))
	}

	return hex.EncodeToString(h.Sum(nil)) + finalExt
}

// Config sets a cache up.
type Config struct {
	// Dir is the directory. Empty means the cache is off.
	Dir string
	// MaxBytes caps the bytes the files take; the least recently used go first.
	MaxBytes int64
	// TTL is how long a file is served after it was written.
	TTL time.Duration
	// Now replaces the clock. Only tests set it.
	Now func() time.Time
	// Warn is told once when the directory can't be used. Nil means slog.
	Warn func(msg string, err error)
}

// Stats is a reading of the cache.
type Stats struct {
	Enabled  bool
	Entries  int
	Bytes    int64
	MaxBytes int64
	Hits     uint64
	Misses   uint64
}

type entry struct {
	name string
	size int64
}

// Cache is the on-disk cache. A nil *Cache is off.
type Cache struct {
	dir  string
	max  int64
	ttl  time.Duration
	now  func() time.Time
	warn func(msg string, err error)

	enabled atomic.Bool
	once    sync.Once
	hits    atomic.Uint64
	misses  atomic.Uint64

	mu    sync.Mutex
	lru   *list.List // front is the most recently used
	index map[string]*list.Element
	bytes int64
}

// Open prepares the directory and reads what it already holds. It never fails:
// a directory that can't be created or written leaves a cache that is off, after
// one warning.
func Open(cfg Config) *Cache {
	c := &Cache{
		dir: cfg.Dir, max: cfg.MaxBytes, ttl: cfg.TTL, now: cfg.Now, warn: cfg.Warn,
		lru: list.New(), index: map[string]*list.Element{},
	}
	if c.now == nil {
		c.now = time.Now
	}
	if c.warn == nil {
		c.warn = defaultWarn
	}
	if cfg.Dir == "" || cfg.MaxBytes <= 0 {
		return c
	}
	if err := c.prepare(); err != nil {
		c.warnOnce("image cache directory is unusable, thumbnails will not be kept on disk", err)

		return c
	}
	c.enabled.Store(true)
	c.scan()

	return c
}

func (c *Cache) prepare() error {
	if err := os.MkdirAll(c.dir, 0o750); err != nil {
		return fmt.Errorf("create: %w", err)
	}
	probe, err := os.CreateTemp(c.dir, tempPrefix+"probe-*"+tempExt)
	if err != nil {
		return fmt.Errorf("write: %w", err)
	}
	name := probe.Name()
	_, werr := probe.Write([]byte("x"))
	cerr := probe.Close()
	_ = os.Remove(name)

	return errors.Join(werr, cerr)
}

// scan indexes the files already there, oldest use first, and drops what the
// cap no longer allows. Only files this package names are looked at.
func (c *Cache) scan() {
	entries, err := os.ReadDir(c.dir)
	if err != nil {
		return
	}
	type found struct {
		entry
		mod time.Time
	}
	var files []found
	for _, e := range entries {
		name := e.Name()
		switch {
		case !e.Type().IsRegular():
		case strings.HasPrefix(name, tempPrefix) && strings.HasSuffix(name, tempExt):
			_ = os.Remove(filepath.Join(c.dir, name)) // a write cut short
		case ourFile.MatchString(name):
			info, ierr := e.Info()
			if ierr == nil {
				files = append(files, found{entry{name, info.Size()}, info.ModTime()})
			}
		}
	}
	slices.SortFunc(files, func(a, b found) int { return a.mod.Compare(b.mod) })
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, f := range files {
		c.index[f.name] = c.lru.PushFront(&entry{f.name, f.size})
		c.bytes += f.size
	}
	c.evictLocked()
}

func defaultWarn(msg string, err error) { slog.Warn(msg, "error", err) }

func (c *Cache) warnOnce(msg string, err error) {
	c.once.Do(func() { c.warn(msg, err) })
}

// Get returns the stored thumbnail, or false for a miss: nothing stored, past
// its expiry, damaged, or the cache is off.
func (c *Cache) Get(k Key) (contentType string, data []byte, ok bool) {
	if c == nil || !c.enabled.Load() {
		return "", nil, false
	}
	name := k.fileName()
	c.mu.Lock()
	_, known := c.index[name]
	c.mu.Unlock()
	if !known {
		c.misses.Add(1)

		return "", nil, false
	}
	raw, err := os.ReadFile(filepath.Join(c.dir, name)) //nolint:gosec // name is a hash this package made
	if err == nil {
		contentType, data, err = c.decode(raw)
	}
	if err != nil {
		c.forget(name)
		c.misses.Add(1)

		return "", nil, false
	}
	c.mu.Lock()
	if el, still := c.index[name]; still {
		c.lru.MoveToFront(el)
	}
	c.mu.Unlock()
	now := c.now()
	_ = os.Chtimes(filepath.Join(c.dir, name), now, now) // recency for the next start; best effort
	c.hits.Add(1)

	return contentType, data, true
}

var (
	errExpired   = errors.New("imagecache: expired")
	errNoHeader  = errors.New("imagecache: no header")
	errBadHeader = errors.New("imagecache: bad header")
)

// decode reads a file's bytes: "FDIMG1 <expiry unix nanos> <content type>\n"
// and then the image.
func (c *Cache) decode(raw []byte) (string, []byte, error) {
	head, body, found := strings.Cut(string(raw), "\n")
	if !found {
		return "", nil, errNoHeader
	}
	fields := strings.SplitN(head, " ", 3)
	if len(fields) != 3 || fields[0] != magic {
		return "", nil, errBadHeader
	}
	expires, err := strconv.ParseInt(fields[1], 10, 64)
	if err != nil {
		return "", nil, fmt.Errorf("imagecache: bad expiry: %w", err)
	}
	if !c.now().Before(time.Unix(0, expires)) {
		return "", nil, errExpired
	}

	return fields[2], []byte(body), nil
}

func (c *Cache) forget(name string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.index[name]; ok {
		c.bytes -= el.Value.(*entry).size
		c.lru.Remove(el)
		delete(c.index, name)
	}
	_ = os.Remove(filepath.Join(c.dir, name))
}

// Put stores a thumbnail. It writes a temporary file and renames it into place,
// so a reader never sees half a file, then evicts the least recently used until
// the cap holds. A failure is one warning and the thumbnail is just not kept.
func (c *Cache) Put(k Key, contentType string, data []byte) {
	if c == nil || !c.enabled.Load() || strings.ContainsAny(contentType, " \r\n") {
		return
	}
	header := fmt.Sprintf("%s %d %s\n", magic, c.now().Add(c.ttl).UnixNano(), contentType)
	size := int64(len(header) + len(data))
	if size > c.max {
		return
	}
	name := k.fileName()
	if err := c.write(name, header, data); err != nil {
		c.warnOnce("image cache write failed, thumbnails are served without it", err)

		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.index[name]; ok {
		c.bytes -= el.Value.(*entry).size
		el.Value = &entry{name, size}
		c.lru.MoveToFront(el)
	} else {
		c.index[name] = c.lru.PushFront(&entry{name, size})
	}
	c.bytes += size
	c.evictLocked()
}

func (c *Cache) write(name, header string, data []byte) error {
	tmp, err := os.CreateTemp(c.dir, tempPrefix+"*"+tempExt)
	if errors.Is(err, fs.ErrNotExist) && os.MkdirAll(c.dir, 0o750) == nil {
		tmp, err = os.CreateTemp(c.dir, tempPrefix+"*"+tempExt)
	}
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	_, werr := tmp.WriteString(header)
	if werr == nil {
		_, werr = tmp.Write(data)
	}
	cerr := tmp.Close()
	if err := errors.Join(werr, cerr); err != nil {
		_ = os.Remove(tmp.Name())

		return fmt.Errorf("write temp file: %w", err)
	}
	if err := os.Rename(tmp.Name(), filepath.Join(c.dir, name)); err != nil {
		_ = os.Remove(tmp.Name())

		return fmt.Errorf("rename into place: %w", err)
	}

	return nil
}

// evictLocked removes the least recently used files until the cap holds.
func (c *Cache) evictLocked() {
	for c.bytes > c.max {
		el := c.lru.Back()
		if el == nil {
			return
		}
		e := el.Value.(*entry)
		c.lru.Remove(el)
		delete(c.index, e.name)
		c.bytes -= e.size
		_ = os.Remove(filepath.Join(c.dir, e.name))
	}
}

// Stats reads the cache's counters.
func (c *Cache) Stats() Stats {
	if c == nil {
		return Stats{}
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	return Stats{
		Enabled: c.enabled.Load(), Entries: len(c.index), Bytes: c.bytes, MaxBytes: c.max,
		Hits: c.hits.Load(), Misses: c.misses.Load(),
	}
}

// DiskCaches reports the cache for the memory stats. A nil cache reports none.
func (c *Cache) DiskCaches() []memstats.DiskCache {
	if c == nil {
		return []memstats.DiskCache{}
	}
	s := c.Stats()

	return []memstats.DiskCache{{
		Name: cacheName, Enabled: s.Enabled, Entries: s.Entries, Bytes: s.Bytes,
		MaxBytes: s.MaxBytes, Hits: s.Hits, Misses: s.Misses,
	}}
}
