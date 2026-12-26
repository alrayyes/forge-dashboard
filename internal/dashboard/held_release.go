package dashboard

import (
	"sync"
	"time"
)

// maxHeldReleases bounds the releases held, so the store cannot grow with every
// release a watched repository ever publishes. The oldest delivery goes first.
const maxHeldReleases = 256

// ReleaseDelivery is the release a delivery carries: everything the release
// dialog shows except the reactions, which no event reports. It is held so the
// dialog opens with no forge read (#7892).
type ReleaseDelivery struct {
	Tag         string
	Name        string
	URL         string
	PublishedAt string
	Notes       string
	Author      *Person
	// Gone says the delivery took the release away: a deletion, a draft, or a
	// release that was unpublished. The dialog finds no such release, as a live
	// read does. A pre-release is not gone: the dialog opens it.
	Gone bool
	// ID, Prerelease and Removed are what the releases list needs. Removed
	// says the release is no longer published at all; a pre-release stays
	// listed and opens in the dialog.
	ID         int64
	Prerelease bool
	Removed    bool
}

type heldReleaseKey struct {
	forge Forge
	repo  string
	tag   string
}

type heldRelease struct {
	details ReleaseDetails
	at      time.Time
	gone    bool
}

type heldReleaseStore struct {
	mu       sync.Mutex
	releases map[heldReleaseKey]heldRelease
}

// holdRelease keeps the release c delivers, replacing any held for its tag. A
// removal is kept too, so a copy read earlier is not served after it.
func (a *Aggregator) holdRelease(c RepoChange) {
	r := c.Release
	if r == nil || r.Tag == "" {
		return
	}
	s := &a.heldReleases
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.releases == nil {
		s.releases = map[heldReleaseKey]heldRelease{}
	}
	now := a.now()
	text, truncated := CapText(r.Notes, MaxDetailsBodyRunes)
	s.releases[heldReleaseKey{c.Forge, c.Repo, r.Tag}] = heldRelease{
		details: ReleaseDetails{
			Tag: r.Tag, Name: r.Name, URL: r.URL, PublishedAt: r.PublishedAt, Prerelease: r.Prerelease,
			Author: r.Author,
			Notes:  DetailsBody{Text: text, Format: FormatMarkdown, Truncated: truncated},
		},
		at: now, gone: r.Gone,
	}
	if len(s.releases) <= maxHeldReleases {
		return
	}
	var oldest heldReleaseKey
	var oldestAt time.Time
	for k, h := range s.releases {
		if oldestAt.IsZero() || h.at.Before(oldestAt) {
			oldest, oldestAt = k, h.at
		}
	}
	delete(s.releases, oldest)
}

// HeldRelease is the release the last delivery for the tag stated, with when it
// arrived. held is false when no delivery named the tag; gone is true when the
// last one took the release away, and details is then empty.
func (a *Aggregator) HeldRelease(forge Forge, repo, tag string) (details ReleaseDetails, at time.Time, held, gone bool) {
	s := &a.heldReleases
	s.mu.Lock()
	defer s.mu.Unlock()

	h, ok := s.releases[heldReleaseKey{forge, repo, tag}]
	if !ok {
		return ReleaseDetails{}, time.Time{}, false, false
	}
	if h.gone {
		return ReleaseDetails{}, h.at, true, true
	}

	return h.details, h.at, true, false
}
