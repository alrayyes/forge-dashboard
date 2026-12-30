package dashboard

import (
	"cmp"
	"context"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"time"
)

type closedKey struct {
	forge  Forge
	repo   string
	number int
}

func compareClosedKeys(a, b closedKey) int {
	return cmp.Or(cmp.Compare(a.forge, b.forge), cmp.Compare(a.repo, b.repo), cmp.Compare(a.number, b.number))
}

// closedItem is what a ledger of closed things needs to know about one.
type closedItem[T any] interface {
	key() closedKey
	closedTime() time.Time
	// withLabels is the item as it is kept.
	withLabels() T
}

// closedLedger is what closed inside ClosedIssueWindow, issues or pull
// requests, with where each forge's next read starts.
type closedLedger[T closedItem[T]] struct {
	mu    sync.Mutex
	items map[closedKey]T
	// gone is when each thing that left its repository was said to, so a read
	// that was already running does not bring it back.
	gone    map[closedKey]time.Time
	cursor  map[Forge]time.Time
	filling map[Forge]bool
	// read is the repositories whose whole window was read, by forge.
	read map[Forge]map[string]bool
}

// Record keeps what a read returned, replacing one already held only when the
// new close is not older, and moves the forge's cursor to it. Nothing is
// dropped here: Prune and List drop what aged out.
func (c *closedLedger[T]) Record(items ...T) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.init()
	for _, item := range items {
		if !c.keep(item) {
			continue
		}
		forge, at := item.key().forge, item.closedTime()
		if at.After(c.cursor[forge]) {
			c.cursor[forge] = at
		}
	}
}

// keep holds an item unless a later close of it is held.
func (c *closedLedger[T]) keep(item T) bool {
	key := item.key()
	if _, ok := c.gone[key]; ok {
		return false
	}
	if held, ok := c.items[key]; ok && held.closedTime().After(item.closedTime()) {
		return false
	}
	c.items[key] = item.withLabels()

	return true
}

// Filled notes that a forge was read up to at, even if nothing had closed, so
// the next read starts there and not at the window's edge.
func (c *closedLedger[T]) Filled(forge Forge, at time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.init()
	delete(c.filling, forge)
	if at.After(c.cursor[forge]) {
		c.cursor[forge] = at
	}
}

// Filling notes that a forge's first read of the window has started, until
// Filled says it finished.
func (c *closedLedger[T]) Filling(forge Forge) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.init()
	c.filling[forge] = true
}

// StartedAt sets the forge's cursor to at when it has none, so a retry after a
// partial first read asks the repos already read for what changed since the
// first try began, even if they had no closes to set it from.
func (c *closedLedger[T]) StartedAt(forge Forge, at time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.init()
	if _, ok := c.cursor[forge]; !ok {
		c.cursor[forge] = at
	}
}

// IsFilling reports whether any forge's first read of the window is running.
func (c *closedLedger[T]) IsFilling() bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	return len(c.filling) > 0
}

func (c *closedLedger[T]) init() {
	if c.items == nil {
		c.items = map[closedKey]T{}
		c.gone = map[closedKey]time.Time{}
		c.cursor = map[Forge]time.Time{}
		c.filling = map[Forge]bool{}
		c.read = map[Forge]map[string]bool{}
	}
}

// Unread is the repos of a forge whose whole window has not been read yet: a
// repo added after the first fill, or one whose first read failed.
func (c *closedLedger[T]) Unread(forge Forge, repos []string) []string {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.init()
	var out []string
	for _, r := range repos {
		if !c.read[forge][r] {
			out = append(out, r)
		}
	}

	return out
}

// MarkRead notes that the whole window of each repo was read.
func (c *closedLedger[T]) MarkRead(forge Forge, repos []string) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.init()
	if c.read[forge] == nil {
		c.read[forge] = map[string]bool{}
	}
	for _, r := range repos {
		c.read[forge][r] = true
	}
}

// dropUpdatedSince drops a held item that is open now and was updated after it
// closed. An open one last updated before the close is a snapshot older than
// the close, so the close stays.
func (c *closedLedger[T]) dropUpdatedSince(key closedKey, updated time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if held, ok := c.items[key]; ok && updated.After(held.closedTime()) {
		delete(c.items, key)
	}
}

// Reopened drops one that is open again. It comes back through Record when it
// closes once more.
func (c *closedLedger[T]) Reopened(forge Forge, repo string, number int) {
	c.mu.Lock()
	defer c.mu.Unlock()

	delete(c.items, closedKey{forge, repo, number})
}

// remove drops one that was deleted or transferred away at the given time, and
// keeps it from being recorded again.
func (c *closedLedger[T]) remove(key closedKey, at time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.init()
	c.gone[key] = at
	delete(c.items, key)
}

// Since is the time to read a forge's closes from: the latest close or fill it
// has seen. ok is false when nothing was read for it yet, which asks for the
// whole window. A cursor older than the window is held at the window's edge,
// since nothing before it is kept.
func (c *closedLedger[T]) Since(forge Forge, now time.Time) (since time.Time, ok bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	at, ok := c.cursor[forge]
	if !ok {
		return time.Time{}, false
	}

	return later(at, now.Add(-ClosedIssueWindow)), true
}

func later(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}

	return b
}

// Prune drops what closed before the window ending at now, so a ledger nobody
// lists does not grow without bound.
func (c *closedLedger[T]) Prune(now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.prune(now)
}

func (c *closedLedger[T]) prune(now time.Time) {
	edge := now.Add(-ClosedIssueWindow)
	for key, item := range c.items {
		if item.closedTime().Before(edge) {
			delete(c.items, key)
		}
	}
	for key, at := range c.gone {
		if at.Before(edge) {
			delete(c.gone, key)
		}
	}
}

// List is everything closed inside the window ending at now, the newest close
// first. What aged out is dropped for good.
func (c *closedLedger[T]) List(now time.Time) []T {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.prune(now)
	out := make([]T, 0, len(c.items))
	for _, item := range c.items {
		out = append(out, item)
	}
	// The tiebreak keeps the order, and so the reply's ETag, the same from one
	// request to the next.
	slices.SortFunc(out, func(a, b T) int {
		return cmp.Or(b.closedTime().Compare(a.closedTime()), compareClosedKeys(a.key(), b.key()))
	})

	return out
}

func (c *closedLedger[T]) hasCursor(forge Forge) bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	_, ok := c.cursor[forge]

	return ok
}

// ClosedIssueFillChunk is how many repos a first read takes at once. Each
// chunk is recorded and marked read as it returns, so a failure late in a long
// list keeps what was read and the next try starts at the repos left (#7597).
const ClosedIssueFillChunk = 10

// ClosedIssueRecent is how far back the first pass of a long first read goes:
// two days, so "today" is whole in any time zone before the 90-day backfill
// has reached every repo.
const ClosedIssueRecent = 48 * time.Hour

// closedRead reads what closed since a time across the named repositories.
type closedRead[T any] func(ctx context.Context, repos []string, since time.Time) ([]T, error)

// closedFill is one forge's read into a ledger. what names the kind of thing,
// for errors and logs.
type closedFill[T closedItem[T]] struct {
	l     *closedLedger[T]
	read  closedRead[T]
	what  string
	forge Forge
	now   time.Time
}

// fillClosed reads one forge's closes into l. A repo whose window was never
// read, the first fill or one added since, is read whole. The others are read
// only for what changed since the last read. A failed read leaves the cursor
// and the repo unmarked, so the next one asks for the same span again.
func fillClosed[T closedItem[T]](ctx context.Context, l *closedLedger[T], read closedRead[T], what string, forge Forge, repos []string, now time.Time) error {
	f := closedFill[T]{l: l, read: read, what: what, forge: forge, now: now}
	fresh := l.Unread(forge, repos)
	if at, ok := l.Since(forge, now); ok {
		if known := without(repos, fresh); len(known) > 0 {
			if err := f.into(ctx, known, at.Add(-ClosedIssueOverlap)); err != nil {
				return err
			}
		}
	}
	if len(fresh) > 0 || !l.hasCursor(forge) {
		if err := f.window(ctx, fresh); err != nil {
			return err
		}
	}
	l.Filled(forge, now)
	l.Prune(now)

	return nil
}

// window reads the whole window of each repo, a chunk at a time.
func (f closedFill[T]) window(ctx context.Context, fresh []string) error {
	f.l.Filling(f.forge)
	if len(fresh) > ClosedIssueFillChunk {
		f.recent(ctx, fresh)
	}
	chunks := slices.Collect(slices.Chunk(fresh, ClosedIssueFillChunk))
	if len(chunks) == 0 {
		chunks = [][]string{fresh}
	}
	for _, chunk := range chunks {
		if err := f.into(ctx, chunk, f.now.Add(-ClosedIssueWindow)); err != nil {
			return err
		}
		f.l.MarkRead(f.forge, chunk)
		f.l.StartedAt(f.forge, f.now)
	}

	return nil
}

// recent reads the last ClosedIssueRecent of every repo before the long
// backfill starts, so a restart shows today's closes at once and not after the
// last chunk (#7597). Best effort: the backfill reads the same span again, so
// a failure here costs nothing but the head start.
func (f closedFill[T]) recent(ctx context.Context, repos []string) {
	if err := f.into(ctx, repos, f.now.Add(-ClosedIssueRecent)); err != nil {
		slog.Warn("recent closed "+f.what+" read failed", "forge", string(f.forge), "error", err)
	}
}

func (f closedFill[T]) into(ctx context.Context, repos []string, since time.Time) error {
	items, err := f.read(ctx, repos, since)
	if err != nil {
		return fmt.Errorf("read closed %s from %s: %w", f.what, f.forge, err)
	}
	f.l.Record(items...)

	return nil
}

// without is repos without the ones in drop.
func without(repos, drop []string) []string {
	var out []string
	for _, r := range repos {
		if !slices.Contains(drop, r) {
			out = append(out, r)
		}
	}

	return out
}
