package dashboard

import (
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The conversation of a pull request or an issue, as the deliveries have said
// it so far: the id and time of each comment written, less the ones deleted.
// Nothing is shown from it yet. A full read of the thread is set against it, by
// the ids and the count, so the record can say whether a list kept from
// deliveries would have been complete (#7908).
//
// Only comments in the conversation are held: a comment on code and a review's
// text are not in the list a details read gives. The store is in memory, so a
// restart starts it empty. A read can then only be compared for comments
// written since the server started, and never across a gap in the deliveries.

// factCommentList counts the thread reads compared with the held comments. It is
// a kind of its own, so it can't move what the time of a new comment proved.
const factCommentList FactKind = "commentList"

const (
	fieldCommentIDs   = "commentIds"
	fieldCommentCount = "commentCount"
)

// maxHeldThreads bounds the threads held, and maxHeldComments the comments held
// of one. A thread past the second is no longer compared.
const (
	maxHeldThreads  = 256
	maxHeldComments = 1000
)

// heldThread is the comments of one thread the deliveries wrote, by id, with the
// time each was written.
type heldThread struct {
	written map[string]int64
	// deleted are the ids a delivery said were deleted. A created delivery for
	// one of them is a redelivery or one out of order, and doesn't bring it back.
	deleted map[string]struct{}
	// overflowed says a comment was left out for want of room.
	overflowed bool
}

// heldThreads holds the threads, oldest first. The zero value is ready.
type heldThreads struct {
	mu      sync.Mutex
	threads map[detailsRow]*heldThread
	order   []detailsRow
}

// holdComments notes what the comment facts of c wrote or deleted.
func (a *Aggregator) holdComments(c RepoChange) {
	s := &a.threads
	for _, f := range c.Facts {
		if f.Kind != FactComment || f.Comment.Kind != CommentConversation || f.Comment.ID == "" {
			continue
		}
		s.mu.Lock()
		s.note(detailsRow{c.Forge, c.Repo, f.Number}, f.Comment)
		s.mu.Unlock()
	}
}

// note applies one comment to its thread. The caller holds s.mu.
func (s *heldThreads) note(row detailsRow, c CommentFact) {
	if c.Write != WriteCreated && c.Write != WriteDeleted {
		return
	}
	t := s.threads[row]
	if t == nil {
		if s.threads == nil {
			s.threads = map[detailsRow]*heldThread{}
		}
		t = &heldThread{written: map[string]int64{}, deleted: map[string]struct{}{}}
		s.threads[row] = t
		s.order = append(s.order, row)
		if len(s.order) > maxHeldThreads {
			delete(s.threads, s.order[0])
			s.order = s.order[1:]
		}
	}
	_, gone := t.deleted[c.ID]
	switch {
	case c.Write == WriteDeleted:
		delete(t.written, c.ID)
		if _, seen := t.deleted[c.ID]; !seen && len(t.deleted) >= maxHeldComments {
			t.overflowed = true
		} else {
			t.deleted[c.ID] = struct{}{}
		}
	case gone:
	case len(t.written) >= maxHeldComments:
		t.overflowed = true
	default:
		t.written[c.ID] = c.At
	}
}

// heldBefore is the ids held for row that were written from since until before,
// sorted, and whether the thread is whole enough to compare.
func (s *heldThreads) heldBetween(row detailsRow, since, before time.Time) ([]string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	t := s.threads[row]
	if t == nil {
		return nil, true
	}
	var ids []string
	for id, at := range t.written {
		if !time.Unix(at, 0).Before(since) && time.Unix(at, 0).Before(before) {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)

	return ids, !t.overflowed
}

// CompareThread sets a full read of a thread, one that began at start, against
// the comments held from deliveries, by their ids and by their count, and
// records both in the ledger under their own kind. A read the forge cut short, a
// read that began when the webhooks didn't work or a gap in them has been seen
// since the server started says nothing. A comment written before the server
// started was never delivered to it, and one written within the read lag before
// the read began may have a delivery still on its way, so neither is compared.
// A thread with nothing on either side is no evidence.
func (a *Aggregator) CompareThread(forge Forge, repo string, number int, start ReadStart, comments []DetailsComment, truncated bool) {
	if truncated || !start.Hooked || !a.webhooksWork(forge, repo) || a.gapSince(forge, repo, a.started) {
		return
	}
	before := start.Began.Add(-detailsReadLag)
	held, whole := a.threads.heldBetween(detailsRow{forge, repo, number}, a.started, before)
	if !whole {
		return
	}
	var read []string
	for _, c := range comments {
		at, err := time.Parse(time.RFC3339, c.CreatedAt)
		if err != nil || at.Before(a.started) || !at.Before(before) {
			continue
		}
		read = append(read, c.ID)
	}
	slices.Sort(read)
	if len(held) == 0 && len(read) == 0 {
		return
	}
	fact := Fact{Kind: FactComment, Forge: forge, Repo: repo, Number: number}
	a.recordComparisons([]Comparison{
		{Fact: fact, Number: number, Field: fieldCommentIDs, Stated: listIDs(held), Read: listIDs(read), Differs: !slices.Equal(held, read)},
		{Fact: fact, Number: number, Field: fieldCommentCount, Stated: strconv.Itoa(len(held)), Read: strconv.Itoa(len(read)), Differs: len(held) != len(read)},
	})
	a.comparisons.flush()
}

// maxListedIDs is how many ids a logged difference names.
const maxListedIDs = 20

func listIDs(ids []string) string {
	if len(ids) > maxListedIDs {
		return strings.Join(ids[:maxListedIDs], ",") + ",..."
	}

	return strings.Join(ids, ",")
}
