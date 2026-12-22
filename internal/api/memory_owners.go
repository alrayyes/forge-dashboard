package api

import "github.com/alrayyes/forge-dashboard/internal/memstats"

// streamBytes is what one open check stream holds beyond the rows it names:
// its channel, its subject map and the goroutines' bookkeeping. Round, for
// ranking.
const streamBytes = 4096

// MemoryOwners reports the cached job logs, counted by their text.
func (c *jobLogCache) MemoryOwners() []memstats.Owner {
	c.mu.Lock()
	defer c.mu.Unlock()

	return []memstats.Owner{{Name: "job_logs", Entries: len(c.items), Bytes: int64(c.size)}}
}

// MemoryOwners reports the cached images, counted by their bytes.
func (l *imageLimits) MemoryOwners() []memstats.Owner {
	l.mu.Lock()
	defer l.mu.Unlock()

	return []memstats.Owner{{Name: "images", Entries: len(l.items), Bytes: int64(l.bytes)}}
}

// MemoryOwners reports the open check streams.
func (c *checkWatches) MemoryOwners() []memstats.Owner {
	c.mu.Lock()
	defer c.mu.Unlock()

	n := len(c.streams)

	return []memstats.Owner{{Name: "check_streams", Entries: n, Bytes: int64(n) * streamBytes, Approximate: true}}
}
