package dashboard

import (
	"cmp"
	"time"
)

// A check delivery doesn't always say what started its run, and another
// delivery about the run may. What that one says is remembered per run, and
// written into the run's facts whichever of the two arrives first.

// RunStart is what started one run, in the forge's own opaque word.
type RunStart struct {
	Forge Forge
	Repo  string
	RunID int64
	Event string
	// Workflow, RunName and RunNumber are what the run says of itself, each
	// its zero value where the delivery said nothing.
	Workflow  string
	RunName   string
	RunNumber int64
}

type runKey struct {
	forge Forge
	repo  string
	run   int64
}

type storedRunStart struct {
	RunStart
	at time.Time
}

// setRun writes what a run's start said into f.
func (f *CheckFact) setRun(s RunStart) {
	f.Event = s.Event
	// A start that says no more than an earlier one keeps what that said.
	f.Workflow = cmp.Or(s.Workflow, f.Workflow)
	f.RunName = cmp.Or(s.RunName, f.RunName)
	f.RunNumber = cmp.Or(s.RunNumber, f.RunNumber)
}

// start remembers what started a run and fills it into the facts held for it.
func (l *checkLedger) start(s RunStart, at time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.expire(at)
	if l.starts == nil {
		l.starts = map[runKey]storedRunStart{}
	}
	key := runKey{s.Forge, s.Repo, s.RunID}
	// A start that says no more than an earlier one keeps what that said.
	var merged CheckFact
	merged.setRun(l.starts[key].RunStart)
	merged.setRun(s)
	s.Workflow, s.RunName, s.RunNumber = merged.Workflow, merged.RunName, merged.RunNumber
	l.starts[key] = storedRunStart{RunStart: s, at: at}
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
	// Taken out and put back under their new key.
	var of []storedCheckFact
	for k, v := range l.held {
		if k.forge == s.Forge && k.repo == s.Repo && k.run == s.RunID {
			of = append(of, v)
			delete(l.held, k)
		}
	}
	for _, v := range of {
		v.setRun(s)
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
