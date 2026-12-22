package serverevent

import "github.com/alrayyes/forge-dashboard/internal/memstats"

// eventBytes is what a waiting event takes: the struct, its strings and a few
// attributes. Round, for ranking.
const eventBytes = 700

// MemoryOwners reports the events still waiting for the database, for the
// memory stats (#8240). The buffer has a fixed size, so this is bounded.
func (b *Buffer) MemoryOwners() []memstats.Owner {
	n := len(b.events)

	return []memstats.Owner{{Name: "event_buffer", Entries: n, Bytes: int64(n) * eventBytes, Approximate: true}}
}
