package api

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"sync/atomic"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// renderedBoard is the dashboard response built from one snapshot for one
// view, and what is worked out from it that every connection on that view
// needs the same. Streams share it, so it is never changed once built.
type renderedBoard struct {
	resp dashboardResponse

	wholeOnce sync.Once
	whole     []byte
	wholeErr  error
	// wholeMarshals counts the times the whole response was marshalled.
	wholeMarshals atomic.Int32

	digestOnce sync.Once
	digested   *boardDigest
}

func newRenderedBoard(r dashboardResponse) *renderedBoard {
	return &renderedBoard{resp: r}
}

// wholeJSON is the whole response as JSON, for a connection that has just
// opened. A connection that is up to date never asks for it.
func (b *renderedBoard) wholeJSON() ([]byte, error) {
	b.wholeOnce.Do(func() {
		b.wholeMarshals.Add(1)
		b.whole, b.wholeErr = json.Marshal(b.resp)
	})

	return b.whole, b.wholeErr
}

// digest is the per-subject and board form of the response that a connection's
// subjectFeed compares against what it last sent.
func (b *renderedBoard) digest() *boardDigest {
	b.digestOnce.Do(func() { b.digested = digestOf(b.resp) })

	return b.digested
}

// digestSubject is one pull request, issue or main branch of a response with
// its serialised data, which is what a connection compares, and the event that
// tells a connection it changed.
type digestSubject struct {
	key  string
	id   subjectEvent
	full subjectEvent
	raw  []byte

	msgOnce sync.Once
	msg     streamEvent
}

func (s *digestSubject) message() streamEvent {
	s.msgOnce.Do(func() { s.msg = subjectMessage(s.full) })

	return s.msg
}

// boardDigest is what subjectFeed.apply reads, built once for every connection
// on the response.
type boardDigest struct {
	subjects []*digestSubject
	// board is the board facts without the time of the pass, for the
	// comparison.
	board []byte
	resp  dashboardResponse
	// scheduled is which scheduled runs the rows list as failed or missed, and
	// which schedules as inactive.
	scheduled string
	// needsLines is which lines the Needs you lists have.
	needsLines string
	// milestoneList is what the milestones list says.
	milestoneList string

	boardOnce sync.Once
	boardMsg  streamEvent
}

// boardMessage is the board event, with the time of the pass.
func (d *boardDigest) boardMessage() streamEvent {
	d.boardOnce.Do(func() {
		data, _ := json.Marshal(boardOf(d.resp))
		d.boardMsg = streamEvent{name: "board", data: data}
	})

	return d.boardMsg
}

func digestOf(r dashboardResponse) *boardDigest {
	d := &boardDigest{resp: r, scheduled: scheduledFingerprint(r.MainBranches.Branches), needsLines: r.needsLines, milestoneList: r.CountsByKind.milestoneList}
	add := func(id, full subjectEvent, data any) {
		raw, _ := json.Marshal(data)
		key := fmt.Sprintf("%s|%s|%s|%s|%d", id.Kind, id.Forge, id.Repo, id.Branch, numberOf(id))
		d.subjects = append(d.subjects, &digestSubject{key: key, id: id, full: full, raw: raw})
	}
	// A connection keeps the identity of each subject for as long as it is
	// open, so the number is copied: a pointer into the response would keep
	// all of it alive.
	numbered := func(n int) *int { return &n }

	for i := range r.PullRequests {
		v := &r.PullRequests[i]
		id := subjectEvent{Kind: "pullRequest", Forge: v.Forge, Repo: v.Repo, Number: numbered(v.Number)}
		full := id
		full.PullRequest = v
		add(id, full, v)
	}
	for i := range r.Issues {
		v := &r.Issues[i]
		id := subjectEvent{Kind: "issue", Forge: v.Forge, Repo: v.Repo, Number: numbered(v.Number)}
		full := id
		full.Issue = v
		add(id, full, v)
	}
	for i := range r.MainBranches.Branches {
		v := &r.MainBranches.Branches[i]
		id := subjectEvent{Kind: "mainBranch", Forge: v.Forge, Repo: v.FullName, Branch: v.Branch}
		full := id
		full.MainBranch = v
		add(id, full, v)
	}
	d.board, _ = json.Marshal(boardOf(r.withoutTimestamp()))

	return d
}

// boardCache holds the latest render of a published snapshot for each view, so
// the streams open on one view build it once between them (#8245). A board
// that was read, not published, has no number to share by and is built for the
// one connection that asked.
type boardCache struct {
	mu      sync.Mutex
	entries map[boardView]*cachedBoard
}

type cachedBoard struct {
	publication uint64
	once        sync.Once
	board       *renderedBoard
}

func newBoardCache() *boardCache {
	return &boardCache{entries: map[boardView]*cachedBoard{}}
}

// render is the board of snap for view: the one a connection before it already
// built from the same publish, or what build returns. Only the latest publish
// of each view is kept, so a connection that is behind and gets an older
// snapshot builds its own without replacing the newer one.
func (c *boardCache) render(snap dashboard.Snapshot, view boardView, build func() dashboardResponse) *renderedBoard {
	if snap.Publication == 0 {
		return newRenderedBoard(build())
	}
	c.mu.Lock()
	entry := c.entries[view]
	if entry == nil || entry.publication < snap.Publication {
		entry = &cachedBoard{publication: snap.Publication}
		c.entries[view] = entry
	} else if entry.publication > snap.Publication {
		c.mu.Unlock()

		return newRenderedBoard(build())
	}
	c.mu.Unlock()

	entry.once.Do(func() { entry.board = newRenderedBoard(build()) })

	return entry.board
}

// sharedBuildContext is ctx without its cancellation. The render a connection
// starts is used by the others too, and the client that happened to be first
// leaving must not leave them a board built from failed reads.
func sharedBuildContext(ctx context.Context) context.Context {
	return context.WithoutCancel(ctx)
}
