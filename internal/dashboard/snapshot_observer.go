package dashboard

// WithSnapshotObserver hands observe every snapshot the board publishes, one at
// a time and in order. It is called while the subscribers are held, so it must
// not block or call back into the Aggregator.
func WithSnapshotObserver(observe func(Snapshot)) AggregatorOption {
	return func(a *Aggregator) { a.observer = observe }
}

// SetSnapshotObserver makes every Aggregator this Service builds from here on
// hand observe its publications (see WithSnapshotObserver). Call once, before
// the first Ensure.
func (s *Service) SetSnapshotObserver(observe func(Snapshot)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.observer = observe
}
