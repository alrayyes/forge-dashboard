package dashboard

import (
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The conversation of a pull request or an issue, as the deliveries have said
// it so far: each comment written, with its edits, less the ones deleted. A full
// read of the thread is set against it, by the ids, the count and the author and
// text of each comment, so the record
// can say whether a list kept from deliveries is complete. Once it has shown
// that often enough, the list is served in place of a forge read (#7908).
//
// Only comments in the conversation are held: a comment on code and a review's
// text are not in the list a details read gives. The store is in memory, so a
// restart starts it empty. A read can then only be compared for comments
// written since the server started, and never across a gap in the deliveries.

// factCommentList counts the thread reads compared with the held comments. It is
// a kind of its own, so it can't move what the time of a new comment proved. A
// read counts once for the ids, once for the count and once for the text.
const factCommentList FactKind = "commentList"

const (
	fieldCommentIDs   = "commentIds"
	fieldCommentCount = "commentCount"
	fieldCommentBody  = "commentBody"
)

// maxHeldThreads bounds the threads held, and maxHeldComments the comments held
// of one. A thread past the second is no longer compared.
const (
	maxHeldThreads  = 256
	maxHeldComments = 1000
)

// heldComment is one comment as the deliveries last stated it.
type heldComment struct {
	author, body string
	at           int64
	edited       bool
}

// heldThread is the comments of one thread the deliveries wrote, by id.
type heldThread struct {
	written map[string]heldComment
	// deleted are the ids a delivery said were deleted. A created delivery for
	// one of them is a redelivery or one out of order, and doesn't bring it back.
	deleted map[string]struct{}
	// overflowed says a comment was left out for want of room.
	overflowed bool
	// unseen says an edit named a comment that isn't held, so the list can't be
	// shown whole. The comparison with a read is not affected.
	unseen bool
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
	if c.Write != WriteCreated && c.Write != WriteDeleted && c.Write != WriteEdited {
		return
	}
	t := s.threads[row]
	if t == nil {
		if s.threads == nil {
			s.threads = map[detailsRow]*heldThread{}
		}
		t = &heldThread{written: map[string]heldComment{}, deleted: map[string]struct{}{}}
		s.threads[row] = t
		s.order = append(s.order, row)
		if len(s.order) > maxHeldThreads {
			delete(s.threads, s.order[0])
			s.order = s.order[1:]
		}
	}
	t.write(c)
}

// write applies one comment to the thread.
func (t *heldThread) write(c CommentFact) {
	_, gone := t.deleted[c.ID]
	switch {
	case c.Write == WriteEdited:
		t.edit(c, gone)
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
		if _, held := t.written[c.ID]; !held {
			t.written[c.ID] = heldComment{author: c.Author, body: c.Body, at: c.At}
		}
	}
}

// edit changes a comment held. One that isn't held can't be told from a gap in
// the list, unless it was deleted.
func (t *heldThread) edit(c CommentFact, gone bool) {
	held, ok := t.written[c.ID]
	if !ok {
		if !gone {
			t.unseen = true
		}

		return
	}
	held.body, held.edited = c.Body, true
	t.written[c.ID] = held
}

// heldBetween is the comments held for row that were written from since until
// before, by id, and whether the thread is whole enough to compare.
func (s *heldThreads) heldBetween(row detailsRow, since, before time.Time) (map[string]heldComment, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	t := s.threads[row]
	if t == nil {
		return nil, true
	}
	held := map[string]heldComment{}
	for id, c := range t.written {
		if at := time.Unix(c.at, 0); !at.Before(since) && at.Before(before) {
			held[id] = c
		}
	}

	return held, !t.overflowed
}

// sameAuthor says a held login and a read login name the same account. A bot is
// "dependabot[bot]" in a delivery and "dependabot" in a GraphQL read, so the
// forge's bot suffix is set aside and case is ignored. A read with no author is
// a deleted account, which a delivery calls "ghost".
func sameAuthor(forge Forge, held, read string) bool {
	if read == "" {
		return held == "" || strings.EqualFold(held, "ghost")
	}
	if c, _ := CapabilitiesOf(forge); c.BotLoginSuffix != "" {
		held, read = strings.TrimSuffix(strings.ToLower(held), c.BotLoginSuffix), strings.TrimSuffix(strings.ToLower(read), c.BotLoginSuffix)
	}

	return strings.EqualFold(held, read)
}

// textDiffers is the ids, sorted, of the comments both sides have whose author
// or text is not the same. The held text is cut as a read cuts it, so a long
// comment is compared by the same part of it.
func textDiffers(forge Forge, held map[string]heldComment, read []DetailsComment) []string {
	var differ []string
	for _, c := range read {
		h, ok := held[c.ID]
		if !ok {
			continue
		}
		text, _ := CapText(h.body, MaxDetailsBodyRunes)
		login := ""
		if c.Author != nil {
			login = c.Author.Login
		}
		if text != c.Text || !sameAuthor(forge, h.author, login) {
			differ = append(differ, c.ID)
		}
	}
	slices.Sort(differ)

	return differ
}

// CompareThread sets a full read of a thread, one that began at start, against
// the comments held from deliveries, by their ids, by their count and by the
// author and text of each comment both have, and records the three in the
// ledger under their own kind. The text is recorded as the ids that differ,
// never the text itself. A read the forge cut short, a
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
	heldBy, whole := a.threads.heldBetween(detailsRow{forge, repo, number}, a.started, before)
	if !whole {
		return
	}
	held := make([]string, 0, len(heldBy))
	for id := range heldBy {
		held = append(held, id)
	}
	slices.Sort(held)
	var read []string
	var compared []DetailsComment
	for _, c := range comments {
		at, err := time.Parse(time.RFC3339, c.CreatedAt)
		if err != nil || at.Before(a.started) || !at.Before(before) {
			continue
		}
		read = append(read, c.ID)
		compared = append(compared, c)
	}
	slices.Sort(read)
	if len(held) == 0 && len(read) == 0 {
		return
	}
	differ := textDiffers(forge, heldBy, compared)
	fact := Fact{Kind: FactComment, Forge: forge, Repo: repo, Number: number}
	a.recordComparisons([]Comparison{
		{Fact: fact, Number: number, Field: fieldCommentIDs, Stated: listIDs(held), Read: listIDs(read), Differs: !slices.Equal(held, read)},
		{Fact: fact, Number: number, Field: fieldCommentCount, Stated: strconv.Itoa(len(held)), Read: strconv.Itoa(len(read)), Differs: len(held) != len(read)},
		{Fact: fact, Number: number, Field: fieldCommentBody, Stated: "", Read: listIDs(differ), Differs: len(differ) > 0},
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

// HeldComments is the conversation of a pull request or issue as the deliveries
// wrote it, served in place of a forge read. It is given only when the record
// shows that lists kept from deliveries agree with full reads in the ids, count,
// author and text of their comments (trustedAgreements agreeing comparisons of
// commentList and none that differed), the repository's webhook works and has
// had no gap since the server started, and the item was opened after it
// started, so no comment came before the first delivery. A thread an edit named
// a comment of that isn't held, or that outgrew its room, is not given: the
// answer stays partial and the one live read fills it.
func (a *Aggregator) HeldComments(forge Forge, repo string, row ItemKindRow, number int) ([]DetailsComment, bool) {
	if c, _ := CapabilitiesOf(forge); !c.DetailsViaWebhook {
		return nil, false
	}
	if !a.comparisons.proven(forge, factCommentList) || !a.webhooksWork(forge, repo) || a.gapSince(forge, repo, a.started) {
		return nil, false
	}
	item, ok := a.HeldItem(forge, repo, row, number)
	if !ok || item.Created == 0 || time.Unix(item.Created, 0).Before(a.started) {
		return nil, false
	}

	return a.threads.served(detailsRow{forge, repo, number})
}

// served is the held comments of row, oldest first, and whether they are whole.
func (s *heldThreads) served(row detailsRow) ([]DetailsComment, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	t := s.threads[row]
	if t == nil {
		return []DetailsComment{}, true
	}
	if t.overflowed || t.unseen {
		return nil, false
	}
	out := make([]DetailsComment, 0, len(t.written))
	for id, c := range t.written {
		text, truncated := CapText(c.body, MaxDetailsBodyRunes)
		none := Reaction{Logins: []string{}}
		d := DetailsComment{
			ID: id, CreatedAt: time.Unix(c.at, 0).UTC().Format(time.RFC3339), Edited: c.edited,
			Text: text, Format: FormatMarkdown, Truncated: truncated,
			Reactions: Reactions{ThumbsUp: none, ThumbsDown: none},
		}
		if c.author != "" {
			d.Author = &Person{Login: c.author}
		}
		out = append(out, d)
	}
	slices.SortFunc(out, func(x, y DetailsComment) int {
		if c := strings.Compare(x.CreatedAt, y.CreatedAt); c != 0 {
			return c
		}

		return strings.Compare(x.ID, y.ID)
	})

	return out, true
}
