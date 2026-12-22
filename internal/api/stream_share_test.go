package api

import (
	"context"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func published(s dashboard.Snapshot, publication uint64) dashboard.Snapshot {
	s.Publication = publication

	return s
}

func TestWriteSnapshot_AnEstablishedStreamDoesNotMarshalTheWholeBoard(t *testing.T) {
	t.Parallel()

	var boards []*renderedBoard
	render := func(s dashboard.Snapshot) *renderedBoard {
		b := renderTitles(s)
		boards = append(boards, b)

		return b
	}
	rec := httptest.NewRecorder()
	var feed subjectFeed

	require.True(t, writeSnapshot(rec, rec, snapshotAt(1, "a"), render, nil, &feed))
	require.True(t, writeSnapshot(rec, rec, snapshotAt(2, "b"), render, nil, &feed))
	require.True(t, writeSnapshot(rec, rec, snapshotAt(3, "c"), render, nil, &feed))

	assert.EqualValues(t, 1, boards[0].wholeMarshals.Load(), "a connection that has just opened gets the whole board")
	assert.EqualValues(t, 0, boards[1].wholeMarshals.Load())
	assert.EqualValues(t, 0, boards[2].wholeMarshals.Load())
}

func TestRenderedBoard_MarshalsTheWholeBoardOnceHoweverOftenItIsAsked(t *testing.T) {
	t.Parallel()

	b := renderTitles(snapshotAt(1, "a"))

	first, err := b.wholeJSON()
	require.NoError(t, err)
	second, err := b.wholeJSON()
	require.NoError(t, err)

	assert.Equal(t, first, second)
	assert.EqualValues(t, 1, b.wholeMarshals.Load())
}

// countingBuild is a build function that counts the snapshots it was asked
// for, by publication.
type countingBuild struct {
	mu    sync.Mutex
	calls map[uint64]int
}

func (c *countingBuild) build(s dashboard.Snapshot) func() dashboardResponse {
	return func() dashboardResponse {
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.calls == nil {
			c.calls = map[uint64]int{}
		}
		c.calls[s.Publication]++

		return renderTitles(s).resp
	}
}

func (c *countingBuild) of(publication uint64) int {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.calls[publication]
}

func TestBoardCache_ConnectionsOnTheSameViewShareOneRender(t *testing.T) {
	t.Parallel()

	cache := newBoardCache()
	var counted countingBuild
	snap := published(snapshotAt(1, "a"), 7)
	view := boardView{}

	one := cache.render(snap, view, counted.build(snap))
	two := cache.render(snap, view, counted.build(snap))
	three := cache.render(snap, view, counted.build(snap))

	assert.Equal(t, 1, counted.of(7))
	assert.Same(t, one, two)
	assert.Same(t, one, three)
}

func TestBoardCache_ConcurrentConnectionsStillRenderOnce(t *testing.T) {
	t.Parallel()

	cache := newBoardCache()
	var counted countingBuild
	snap := published(snapshotAt(1, "a"), 7)

	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() { cache.render(snap, boardView{}, counted.build(snap)) })
	}
	wg.Wait()

	assert.Equal(t, 1, counted.of(7))
}

func TestBoardCache_EachViewIsRenderedForItself(t *testing.T) {
	t.Parallel()

	cache := newBoardCache()
	var counted countingBuild
	snap := published(snapshotAt(1, "a"), 7)
	plain, drafts, hidden := boardView{}, boardView{includeDrafts: true}, boardView{includeHidden: true}

	a := cache.render(snap, plain, counted.build(snap))
	b := cache.render(snap, drafts, counted.build(snap))
	c := cache.render(snap, hidden, counted.build(snap))

	assert.Equal(t, 3, counted.of(7))
	assert.NotSame(t, a, b)
	assert.NotSame(t, a, c)
	assert.Same(t, b, cache.render(snap, drafts, counted.build(snap)))
}

func TestBoardCache_ANewPublishIsRenderedAgain(t *testing.T) {
	t.Parallel()

	cache := newBoardCache()
	var counted countingBuild
	one, two := published(snapshotAt(1, "a"), 7), published(snapshotAt(1, "b"), 8)

	first := cache.render(one, boardView{}, counted.build(one))
	second := cache.render(two, boardView{}, counted.build(two))

	assert.NotSame(t, first, second)
	assert.Equal(t, "b", second.resp.PullRequests[0].Title)
	assert.Equal(t, 1, counted.of(8))
}

func TestBoardCache_ASnapshotThatWasNotPublishedIsNeverShared(t *testing.T) {
	t.Parallel()

	cache := newBoardCache()
	var counted countingBuild
	snap := snapshotAt(1, "a")

	a := cache.render(snap, boardView{}, counted.build(snap))
	b := cache.render(snap, boardView{}, counted.build(snap))

	assert.Equal(t, 2, counted.of(0))
	assert.NotSame(t, a, b)
}

func TestBoardCache_AnOlderPublishDoesNotReplaceANewerRender(t *testing.T) {
	t.Parallel()

	cache := newBoardCache()
	var counted countingBuild
	older, newer := published(snapshotAt(1, "old"), 7), published(snapshotAt(1, "new"), 8)
	current := cache.render(newer, boardView{}, counted.build(newer))

	late := cache.render(older, boardView{}, counted.build(older))

	assert.Equal(t, "old", late.resp.PullRequests[0].Title, "a slow connection still gets its own snapshot")
	assert.Same(t, current, cache.render(newer, boardView{}, counted.build(newer)))
	assert.Equal(t, 1, counted.of(8))
}

func TestBoardCache_TheFirstConnectionLeavingDoesNotSpoilTheSharedRender(t *testing.T) {
	t.Parallel()

	cache := newBoardCache()
	snap := published(snapshotAt(1, "a"), 7)
	type key struct{}
	ctx, cancel := context.WithCancel(context.WithValue(t.Context(), key{}, 1))
	var seen atomic.Bool

	cache.render(snap, boardView{}, func() dashboardResponse {
		cancel()
		seen.Store(sharedBuildContext(ctx).Err() == nil)

		return renderTitles(snap).resp
	})

	assert.True(t, seen.Load(), "one client going away mid-render must not fail it for the others")
	assert.Equal(t, 1, sharedBuildContext(ctx).Value(key{}))
}

func TestSubjectFeed_ConnectionsShareTheEventsOfOneBoard(t *testing.T) {
	t.Parallel()

	before := newRenderedBoard(respWith([]pullRequestView{prView(1, "a"), prView(2, "b")}, nil))
	after := newRenderedBoard(respWith([]pullRequestView{prView(1, "a2"), prView(2, "b")}, nil))
	feeds := make([]subjectFeed, 3)
	var events [3][]streamEvent
	for i := range feeds {
		feeds[i].apply(before.digest())
		events[i] = feeds[i].apply(after.digest())
		require.Len(t, events[i], 1)
	}

	for i := 1; i < len(feeds); i++ {
		assert.Same(t, &events[0][0].data[0], &events[i][0].data[0], "one marshal of the change, not one per connection")
	}
}

// streamedThrough runs one connection over a first snapshot and the queued
// ones, rendering with render.
func streamedThrough(t *testing.T, render func(dashboard.Snapshot) *renderedBoard, initial dashboard.Snapshot, queued ...dashboard.Snapshot) string {
	t.Helper()
	ch := make(chan dashboard.Snapshot, len(queued))
	for _, s := range queued {
		ch <- s
	}
	close(ch)
	rec := httptest.NewRecorder()
	streamSnapshots(context.Background(), nil, rec, rec, initial, ch, render, nil, nil)

	return rec.Body.String()
}

func TestStreamSnapshots_ThreeConnectionsOnOneViewRenderAPublishOnce(t *testing.T) {
	t.Parallel()

	cache := newBoardCache()
	var counted countingBuild
	render := func(s dashboard.Snapshot) *renderedBoard {
		return cache.render(s, boardView{}, counted.build(s))
	}

	for range 3 {
		streamedThrough(t, render, snapshotAt(1, "a"), published(snapshotAt(2, "b"), 5))
	}

	assert.Equal(t, 3, counted.of(0), "each connection reads its own first snapshot")
	assert.Equal(t, 1, counted.of(5), "the published one is rendered once for all three")
}

func TestStreamSnapshots_ASharedRenderSendsWhatAnUnsharedOneDoes(t *testing.T) {
	t.Parallel()

	initial := snapshotAt(1, "a")
	queued := []dashboard.Snapshot{
		published(snapshotAt(2, "b"), 1),
		published(snapshotAt(3, "b"), 2),
		published(snapshotAt(4, "c"), 3),
	}
	// The hidden-draft count follows the day, so the board facts change too.
	withBoard := func(s dashboard.Snapshot) dashboardResponse {
		r := renderTitles(s).resp
		r.HiddenDrafts = s.GeneratedAt.Day()

		return r
	}
	want := streamedThrough(t, func(s dashboard.Snapshot) *renderedBoard { return newRenderedBoard(withBoard(s)) }, initial, queued...)
	require.Contains(t, want, "event: subject")
	require.Contains(t, want, "event: board")

	cache := newBoardCache()
	shared := func(s dashboard.Snapshot) *renderedBoard {
		return cache.render(s, boardView{}, func() dashboardResponse { return withBoard(s) })
	}
	for range 3 {
		assert.Equal(t, want, streamedThrough(t, shared, initial, queued...))
	}
}

func TestStreamSnapshots_ConnectionsOnDifferentViewsKeepTheirOwn(t *testing.T) {
	t.Parallel()

	cache := newBoardCache()
	renderFor := func(view boardView) func(dashboard.Snapshot) *renderedBoard {
		return func(s dashboard.Snapshot) *renderedBoard {
			return cache.render(s, view, func() dashboardResponse {
				title := "without drafts"
				if view.includeDrafts {
					title = "with drafts"
				}
				r := respWith([]pullRequestView{prView(1, title)}, nil)
				r.GeneratedAt = s.GeneratedAt

				return r
			})
		}
	}
	queued := published(snapshotAt(2, "x"), 4)

	plain := streamedThrough(t, renderFor(boardView{}), snapshotAt(1, "x"), queued)
	drafts := streamedThrough(t, renderFor(boardView{includeDrafts: true}), snapshotAt(1, "x"), queued)

	assert.Contains(t, plain, "without drafts")
	assert.NotContains(t, plain, "with drafts")
	assert.Contains(t, drafts, "with drafts")
	assert.NotContains(t, drafts, "without drafts")
}
