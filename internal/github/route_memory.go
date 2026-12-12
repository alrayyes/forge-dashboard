package github

import "sync"

// RouteMemory remembers which installation reported each repo, across the
// Multi values, or the single installation's Clients, built from the same
// installations. The API builds its sources
// again for each on-demand read; a Multi that has not fetched yet knows no
// routes, so without this it would send every repo to the first installation.
// The zero value is not usable: take one from NewRouteMemory.
type RouteMemory struct {
	mu    sync.Mutex
	owner map[string]int64 // lower-cased owner/name to installation ID
}

// NewRouteMemory returns an empty memory.
func NewRouteMemory() *RouteMemory {
	return &RouteMemory{owner: map[string]int64{}}
}

// replace swaps in the latest full set of routes.
func (r *RouteMemory) replace(owner map[string]int64) {
	r.mu.Lock()
	defer r.mu.Unlock()

	r.owner = owner
}

// installation is the installation that last reported the repo, if any.
func (r *RouteMemory) installation(key string) (int64, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()

	id, ok := r.owner[key]

	return id, ok
}

// RouteOf says which installation would read owner/name, and whether a fetch
// reported the repo there (false means it fell back to the first installation).
// A failed read logs it, so an operator can tell a wrong route from a refusal.
func (m *Multi) RouteOf(owner, name string) (id int64, account string, learned bool) {
	if len(m.members) == 0 {
		return 0, "", false
	}
	i, learned := m.lookup(owner, name)

	return m.members[i].ID, m.members[i].Account, learned
}
