package dashboard

import "github.com/alrayyes/forge-dashboard/internal/memstats"

// closedIssueBytes is what a ledger row takes beyond its text: the struct, its
// times and the map slot.
const closedIssueBytes = 250

// labelBytes is what one label of a held issue takes beyond its text.
const labelBytes = 80

// MemoryOwners reports the ledger for the memory stats (#8240). A nil ledger
// reports nothing.
func (c *ClosedIssues) MemoryOwners() []memstats.Owner {
	if c == nil {
		return []memstats.Owner{}
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	o := memstats.Owner{Name: "closed_issues", Entries: len(c.items), Approximate: true}
	for _, it := range c.items {
		o.Bytes += closedIssueBytes + int64(len(it.Repo)+len(it.Title)+len(it.URL)+len(it.Author)+len(it.AuthorAvatarURL)) +
			int64(len(it.Labels))*labelBytes
	}

	return []memstats.Owner{o}
}
