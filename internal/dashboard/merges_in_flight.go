package dashboard

import (
	"strconv"
	"sync"
)

// MergesInFlight remembers which pull requests have a merge call under way, so
// a second merge or an auto-merge change for the same one can be refused
// instead of racing it. Every path that merges (a click, the background
// auto-merge pass, a merge-stack job) marks the pull request here, and the
// API reads the same instance. The zero value is ready to use.
type MergesInFlight struct {
	mu   sync.Mutex
	open map[string]struct{}
}

func mergeInFlightKey(forge Forge, repo string, number int) string {
	return string(forge) + "\x00" + repo + "\x00" + strconv.Itoa(number)
}

// Begin marks the pull request as being merged. False when a merge of it is
// already under way. A nil tracker never refuses. The caller defers release.
func (m *MergesInFlight) Begin(forge Forge, repo string, number int) (release func(), ok bool) {
	if m == nil {
		return func() {}, true
	}
	key := mergeInFlightKey(forge, repo, number)
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, busy := m.open[key]; busy {
		return nil, false
	}
	if m.open == nil {
		m.open = map[string]struct{}{}
	}
	m.open[key] = struct{}{}

	return func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		delete(m.open, key)
	}, true
}

// Active reports whether a merge of the pull request is under way.
func (m *MergesInFlight) Active(forge Forge, repo string, number int) bool {
	if m == nil {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	_, busy := m.open[mergeInFlightKey(forge, repo, number)]

	return busy
}

// WithMergesInFlight makes the background merges mark the pull request they
// merge in m.
func WithMergesInFlight(m *MergesInFlight) AggregatorOption {
	return func(a *Aggregator) { a.merges = m }
}
