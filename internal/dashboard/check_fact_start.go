package dashboard

import "time"

// A check delivery doesn't always say what started its run, and another
// delivery about the run may. What that one says is remembered per run, and
// written into the run's facts whichever of the two arrives first.

// RunStart is what started one run, in the forge's own opaque word.
type RunStart struct {
	Forge Forge
	Repo  string
	RunID int64
	Event string
}

type runKey struct {
	forge Forge
	repo  string
	run   int64
}

type storedRunStart struct {
	event string
	at    time.Time
}

// start remembers what started a run and fills it into the facts held for it.
func (l *checkLedger) start(s RunStart, at time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.expire(at)
	if l.starts == nil {
		l.starts = map[runKey]storedRunStart{}
	}
	l.starts[runKey{s.Forge, s.Repo, s.RunID}] = storedRunStart{event: s.Event, at: at}
	for len(l.starts) > maxCheckFacts {
		var oldest runKey
		var oldestAt time.Time
		for k, v := range l.starts {
			if oldestAt.IsZero() || v.at.Before(oldestAt) {
				oldest, oldestAt = k, v.at
			}
		}
		delete(l.starts, oldest)
	}
	// Taken out and put back under their new key, which joins a fact with a twin
	// that was already filled.
	var of []storedCheckFact
	for k, v := range l.held {
		if k.forge == s.Forge && k.repo == s.Repo && k.run == s.RunID {
			of = append(of, v)
			delete(l.held, k)
		}
	}
	for _, v := range of {
		v.Event = s.Event
		l.put(v)
	}
}

// RecordRunStart keeps what a delivery said started a run. Nil says nothing.
func (a *Aggregator) RecordRunStart(s *RunStart) {
	if s != nil {
		a.checkFacts.start(*s, a.now())
	}
}

// CheckFacts is the check facts held for comparing with reads.
func (a *Aggregator) CheckFacts() []CheckFact {
	return a.checkFacts.facts()
}
