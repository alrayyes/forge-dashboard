package github

import "sync"

// headChecksMax bounds the cache. Reaching it empties it, which costs one
// more read per head that still needs one.
const headChecksMax = 2000

// HeadChecksCache remembers what a read of a head commit's checks found: how
// many cancelled runs a later run replaced, for as long as the commit's check
// counts stay the same.
type HeadChecksCache struct {
	mu      sync.Mutex
	entries map[string]headAnswer
}

type headAnswer struct {
	counts   string
	replaced int
}

// NewHeadChecksCache returns an empty cache.
func NewHeadChecksCache() *HeadChecksCache {
	return &HeadChecksCache{entries: map[string]headAnswer{}}
}

func (c *HeadChecksCache) get(id, counts string) (int, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[id]

	return e.replaced, ok && e.counts == counts
}

func (c *HeadChecksCache) put(id, counts string, replaced int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.entries) >= headChecksMax {
		clear(c.entries)
	}
	c.entries[id] = headAnswer{counts: counts, replaced: replaced}
}

// ShareHeadChecksCache makes this Client use cache. A source builder makes a
// fresh Client per settings load, so a head is read once across them.
func (c *Client) ShareHeadChecksCache(cache *HeadChecksCache) { c.headChecks = cache }
