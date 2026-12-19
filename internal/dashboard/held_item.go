package dashboard

import (
	"sync"
	"time"
)

// maxHeldItems bounds the descriptions held, so the store cannot grow with every
// pull request and issue a watched repository ever sees. The oldest delivery
// goes first.
const maxHeldItems = 256

// ItemDelivery is what a pull request or issue delivery states of the item: its
// description, and for an issue its state. Comments, reactions and references
// are not in the event, so the dialog still needs one live read for them. It is
// held so the dialog opens with the description and no forge read (#7892).
type ItemDelivery struct {
	// Row says whether the item is a pull request or an issue.
	Row    ItemKindRow
	Number int
	Body   string
	// State is the issue's state; empty for a pull request.
	State IssueState
	// At is when the forge last updated the item, in Unix seconds, or 0 when the
	// delivery did not say. A delivery older than the one held is ignored.
	At int64
	// Created is when the item was opened, in Unix seconds, or 0 when the
	// delivery did not say. A thread is only held whole for an item opened after
	// the server started, since no comment before then was delivered to it.
	Created int64
	// Gone says the item left the repository (a deleted or transferred issue), so
	// nothing is held for it.
	Gone bool
}

// HeldItem is the description the last delivery for an item stated.
type HeldItem struct {
	Body string
	// Truncated says the description was cut to the length a dialog shows.
	Truncated bool
	State     IssueState
	At        time.Time
	// Created is when the item was opened, in Unix seconds, or 0 when no
	// delivery said.
	Created int64
}

type heldItemKey struct {
	forge  Forge
	repo   string
	row    ItemKindRow
	number int
}

type heldItemEntry struct {
	item  HeldItem
	stamp int64
}

type heldItemStore struct {
	mu    sync.Mutex
	items map[heldItemKey]heldItemEntry
}

// holdItem keeps the description c delivers, replacing any held for the item
// unless the held one is newer. An item that left the repository is forgotten.
func (a *Aggregator) holdItem(c RepoChange) {
	d := c.Item
	if d == nil || d.Number <= 0 {
		return
	}
	s := &a.heldItems
	s.mu.Lock()
	defer s.mu.Unlock()

	key := heldItemKey{c.Forge, c.Repo, d.Row, d.Number}
	if d.Gone {
		delete(s.items, key)

		return
	}
	if s.items == nil {
		s.items = map[heldItemKey]heldItemEntry{}
	}
	if held, ok := s.items[key]; ok && d.At != 0 && held.stamp > d.At {
		return
	}
	now := a.now()
	text, truncated := CapText(d.Body, MaxDetailsBodyRunes)
	s.items[key] = heldItemEntry{item: HeldItem{Body: text, Truncated: truncated, State: d.State, At: now, Created: d.Created}, stamp: d.At}
	if len(s.items) <= maxHeldItems {
		return
	}
	var oldest heldItemKey
	var oldestAt time.Time
	for k, h := range s.items {
		if oldestAt.IsZero() || h.item.At.Before(oldestAt) {
			oldest, oldestAt = k, h.item.At
		}
	}
	delete(s.items, oldest)
}

// HeldItem is the description the last delivery for the pull request or issue
// stated. held is false when none did.
func (a *Aggregator) HeldItem(forge Forge, repo string, row ItemKindRow, number int) (item HeldItem, held bool) {
	s := &a.heldItems
	s.mu.Lock()
	defer s.mu.Unlock()

	e, ok := s.items[heldItemKey{forge, repo, row, number}]

	return e.item, ok
}

// Description is the held text as a dialog's description. It names no reaction:
// no event reports one.
func (h HeldItem) Description() DetailsBody {
	none := Reaction{Logins: []string{}}

	return DetailsBody{Text: h.Body, Format: FormatMarkdown, Truncated: h.Truncated, Reactions: Reactions{ThumbsUp: none, ThumbsDown: none}}
}
