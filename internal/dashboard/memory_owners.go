package dashboard

import (
	"encoding/json"
	"io"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/memstats"
)

// Rough sizes of one entry, in bytes, for the stores whose rows are small
// structs of strings: what the entry and its map slot take, counted by hand and
// kept round. The owners built from them say so (Approximate), because they
// are there to rank the stores, not to audit them.
const (
	checkFactBytes   = 600
	checkBytes       = 800
	heldItemBytes    = 300
	heldReleaseBytes = 1500
	seenEntryBytes   = 150
	runBytes         = 400
)

// MemoryOwners reports the big in-memory stores of the current Aggregator, for
// the memory stats (#8240): the snapshot and what is kept beside it, and the
// stores webhook deliveries fill. Its cost is a pass over each store and one
// encoding of the snapshot when it has changed since the last reading, so it
// is for a person's request, not a hot path.
func (a *Aggregator) MemoryOwners() []memstats.Owner {
	snap := a.Get()

	return []memstats.Owner{
		a.sized.owner(snap),
		a.savedOwner(),
		a.subscribersOwner(),
		a.checkFactsOwner(),
		a.keptChecksOwner(),
		a.heldItemsOwner(),
		a.heldReleasesOwner(),
		a.seenOwner(),
		a.runLedgerOwner(),
	}
}

// MemoryOwners reports the current Aggregator's. A Service with none reports
// nothing, never nil.
func (s *Service) MemoryOwners() []memstats.Owner {
	agg := s.aggregator()
	if agg == nil {
		return []memstats.Owner{}
	}

	return agg.MemoryOwners()
}

// snapshotSize remembers the measured size of the snapshot. Encoding it
// allocates the whole JSON for a moment, which a process near its memory limit
// should not do on every read, so the encoding is repeated only once the
// snapshot has a new generation time or a different number of rows.
type snapshotSize struct {
	mu      sync.Mutex
	at      time.Time
	entries int
	bytes   int64
	known   bool
}

// owner is the board the page reads. Its bytes are the length of its JSON,
// which is less than what it takes on the heap (strings and slice headers cost
// more) but moves with it.
func (c *snapshotSize) owner(snap Snapshot) memstats.Owner {
	entries := len(snap.PullRequests) + len(snap.Issues) + len(snap.Repos) + len(snap.MainBranches)

	c.mu.Lock()
	defer c.mu.Unlock()

	if !c.known || !c.at.Equal(snap.GeneratedAt) || c.entries != entries {
		var n countingWriter
		_ = json.NewEncoder(&n).Encode(snap)
		c.at, c.entries, c.bytes, c.known = snap.GeneratedAt, entries, int64(n), true
	}

	return memstats.Owner{Name: "snapshot", Entries: entries, Bytes: c.bytes, Approximate: true}
}

type countingWriter int64

var _ io.Writer = (*countingWriter)(nil)

func (c *countingWriter) Write(p []byte) (int, error) {
	*c += countingWriter(len(p))

	return len(p), nil
}

// savedOwner is the payload kept for each repo so a refresh writes only what
// changed: a second copy of the rows, as bytes.
func (a *Aggregator) savedOwner() memstats.Owner {
	a.savedMu.Lock()
	defer a.savedMu.Unlock()

	o := memstats.Owner{Name: "snapshot_saved"}
	for _, byRepo := range a.saved {
		for _, payload := range byRepo {
			o.Entries++
			o.Bytes += int64(len(payload))
		}
	}

	return o
}

// subscribersOwner is the open streams. Each holds one snapshot it has not read
// yet, which shares its rows with the current one, so no bytes are charged.
func (a *Aggregator) subscribersOwner() memstats.Owner {
	a.subsMu.Lock()
	defer a.subsMu.Unlock()

	return memstats.Owner{Name: "snapshot_subscribers", Entries: len(a.subs), Approximate: true}
}

func (a *Aggregator) checkFactsOwner() memstats.Owner {
	l := &a.checkFacts
	l.mu.Lock()
	defer l.mu.Unlock()

	n := len(l.held) + len(l.starts)

	return memstats.Owner{Name: "check_facts", Entries: n, Bytes: int64(n) * checkFactBytes, Approximate: true}
}

func (a *Aggregator) keptChecksOwner() memstats.Owner {
	s := &a.keptChecks
	s.mu.Lock()
	defer s.mu.Unlock()

	var n int
	for _, c := range s.held {
		n += len(c.checks)
	}

	return memstats.Owner{Name: "kept_checks", Entries: n, Bytes: int64(n) * checkBytes, Approximate: true}
}

func (a *Aggregator) heldItemsOwner() memstats.Owner {
	s := &a.heldItems
	s.mu.Lock()
	defer s.mu.Unlock()

	o := memstats.Owner{Name: "held_items", Entries: len(s.items), Approximate: true}
	for _, e := range s.items {
		o.Bytes += heldItemBytes + int64(len(e.item.Body))
	}

	return o
}

func (a *Aggregator) heldReleasesOwner() memstats.Owner {
	s := &a.heldReleases
	s.mu.Lock()
	defer s.mu.Unlock()

	n := len(s.releases)

	return memstats.Owner{Name: "held_releases", Entries: n, Bytes: int64(n) * heldReleaseBytes, Approximate: true}
}

func (a *Aggregator) seenOwner() memstats.Owner {
	w := &a.seen
	w.mu.Lock()
	defer w.mu.Unlock()

	n := len(w.last) + len(w.stored) + len(w.commits) + len(w.runs)

	return memstats.Owner{Name: "webhook_seen", Entries: n, Bytes: int64(n) * seenEntryBytes, Approximate: true}
}

func (a *Aggregator) runLedgerOwner() memstats.Owner {
	l := &a.runLedger
	l.mu.Lock()
	defer l.mu.Unlock()

	var n int
	for _, c := range l.commits {
		n += len(c.runs)
	}

	return memstats.Owner{Name: "webhook_runs", Entries: n, Bytes: int64(n) * runBytes, Approximate: true}
}
