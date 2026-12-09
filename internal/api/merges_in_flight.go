package api

import (
	"net/http"
	"strconv"
	"sync"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// mergesInFlight remembers which pull requests have a merge call under way, so
// an auto-merge change for the same one can be refused instead of racing it.
type mergesInFlight struct {
	mu   sync.Mutex
	open map[string]struct{}
}

func newMergesInFlight() *mergesInFlight {
	return &mergesInFlight{open: map[string]struct{}{}}
}

func mergeKey(t actionTarget) string {
	return t.req.Forge + "\x00" + t.req.FullName + "\x00" + strconv.Itoa(t.req.Number)
}

// begin marks the pull request as being merged. False when a merge of it is
// already under way. A nil tracker (a Deps not built by NewMux) never
// refuses. The release func must be deferred by the caller.
func (m *mergesInFlight) begin(t actionTarget) (release func(), ok bool) {
	if m == nil {
		return func() {}, true
	}
	key := mergeKey(t)
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, busy := m.open[key]; busy {
		return nil, false
	}
	m.open[key] = struct{}{}

	return func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		delete(m.open, key)
	}, true
}

func (m *mergesInFlight) active(t actionTarget) bool {
	if m == nil {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	_, busy := m.open[mergeKey(t)]

	return busy
}

// refuseIfMerging answers 409 when a merge of the pull request is under way.
func refuseIfMerging(w http.ResponseWriter, deps Deps, t actionTarget) bool {
	if !deps.merging.active(t) {
		return false
	}
	writeQueueRefusal(w, dashboard.ActionNotMergeable, "This pull request is being merged right now. Try again once that finishes.")

	return true
}
