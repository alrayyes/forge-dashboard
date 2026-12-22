package apistats

import "github.com/alrayyes/forge-dashboard/internal/memstats"

// bucketBytes is what one bucket takes: its key (a few short strings), its
// counts and the map slot. Round, for ranking.
const bucketBytes = 220

// MemoryOwners reports the counters for the memory stats (#8240). They are
// bounded by MaxBuckets, so this is the ceiling's neighbour, not a suspect. A
// nil *Counters reports nothing.
func (c *Counters) MemoryOwners() []memstats.Owner {
	if c == nil {
		return []memstats.Owner{}
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	return []memstats.Owner{{
		Name: "forge_api_counters", Entries: len(c.m), Bytes: int64(len(c.m)) * bucketBytes, Approximate: true,
	}}
}
