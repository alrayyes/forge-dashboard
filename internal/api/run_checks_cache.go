package api

import (
	"container/list"
	"strings"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/memstats"
)

// runChecksCacheRuns bounds how many finished runs' checks are kept.
const runChecksCacheRuns = 64

// runChecksTTL is how long a finished run's checks are kept. A rerun made on
// the forge shows once the stored schedule reads its new start, or at the
// latest after this, as does a log excerpt that could not be read.
const runChecksTTL = 10 * time.Minute

// runChecksKey names one attempt of a run: a rerun keeps the run's id and
// moves its times.
type runChecksKey struct {
	forge    string
	fullName string
	runID    int64
	status   dashboard.ScheduleRunStatus
	started  int64
	finished int64
}

func newRunChecksKey(forge, fullName string, run dashboard.ScheduleRun) runChecksKey {
	return runChecksKey{
		forge: forge, fullName: strings.ToLower(fullName), runID: run.ID, status: run.Status,
		started: run.StartedAt.UnixNano(), finished: run.FinishedAt.UnixNano(),
	}
}

// settledRunChecks reports whether checks are final for run: it is over, and
// no job of it is still going.
func settledRunChecks(run dashboard.ScheduleRun, checks []dashboard.Check) bool {
	switch run.Status {
	case dashboard.ScheduleRunSuccess, dashboard.ScheduleRunFailure, dashboard.ScheduleRunCancelled, dashboard.ScheduleRunSkipped:
	default:
		return false
	}
	for _, c := range checks {
		if c.State == dashboard.CheckRunning || c.State == dashboard.CheckQueued {
			return false
		}
	}

	return len(checks) > 0 && !run.FinishedAt.IsZero()
}

// runChecksCache keeps the checks of finished runs, the least recently read
// going first.
type runChecksCache struct {
	mu    sync.Mutex
	items map[runChecksKey]*list.Element
	order *list.List // front is the most recently read
}

type keptRunChecks struct {
	key    runChecksKey
	checks []dashboard.Check
	at     time.Time
}

func newRunChecksCache() *runChecksCache {
	return &runChecksCache{items: map[runChecksKey]*list.Element{}, order: list.New()}
}

func (c *runChecksCache) get(k runChecksKey, now time.Time) ([]dashboard.Check, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	el, ok := c.items[k]
	if !ok {
		return nil, false
	}
	kept := el.Value.(*keptRunChecks)
	if now.Sub(kept.at) >= runChecksTTL {
		c.remove(el)

		return nil, false
	}
	c.order.MoveToFront(el)

	return kept.checks, true
}

func (c *runChecksCache) put(k runChecksKey, checks []dashboard.Check, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.items[k]; ok {
		c.remove(el)
	}
	c.items[k] = c.order.PushFront(&keptRunChecks{key: k, checks: checks, at: now})
	for c.order.Len() > runChecksCacheRuns {
		c.remove(c.order.Back())
	}
}

// drop forgets every attempt kept of run runID.
func (c *runChecksCache) drop(forge, fullName string, runID int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	fullName = strings.ToLower(fullName)
	for k, el := range c.items {
		if k.forge == forge && k.fullName == fullName && k.runID == runID {
			c.remove(el)
		}
	}
}

// dropRepo forgets every run kept of one repository.
func (c *runChecksCache) dropRepo(forge, fullName string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	fullName = strings.ToLower(fullName)
	for k, el := range c.items {
		if k.forge == forge && k.fullName == fullName {
			c.remove(el)
		}
	}
}

// remove takes el out. The caller holds the lock.
func (c *runChecksCache) remove(el *list.Element) {
	delete(c.items, el.Value.(*keptRunChecks).key)
	c.order.Remove(el)
}

// runCheckBytes is what one kept check holds besides its excerpt. Round, for
// ranking.
const runCheckBytes = 512

// MemoryOwners reports the kept run checks.
func (c *runChecksCache) MemoryOwners() []memstats.Owner {
	c.mu.Lock()
	defer c.mu.Unlock()
	var bytes int64
	for _, el := range c.items {
		for _, check := range el.Value.(*keptRunChecks).checks {
			bytes += runCheckBytes + int64(len(check.Excerpt))
		}
	}

	return []memstats.Owner{{Name: "run_checks", Entries: len(c.items), Bytes: bytes, Approximate: true}}
}
