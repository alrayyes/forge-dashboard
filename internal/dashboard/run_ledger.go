package dashboard

import (
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"
)

// A workflow run delivery says a run exists for a commit, and how far it has
// got. A check run delivery can't say that of a run held for approval or one
// that failed to start, since neither has a job. The ledger keeps what run
// deliveries said, per commit and run id, so the server can tell whether it
// knows every run of a commit. It is compared with reads like a check fact, is
// shown nowhere, and is held in memory only: the deliveries that would bring it
// up to date are in memory too, so a copy that outlived a restart could not
// know what arrived while the server was down.

// Bounds on what the ledger holds. A commit is held at most heldFactLife.
const (
	maxRunCommits       = 500
	maxRunsPerCommit    = 50
	maxRunDisagreements = 200
)

// conclusionActionRequired is the conclusion GitHub gives a run held until a
// maintainer approves it.
const conclusionActionRequired CheckConclusion = "action_required"

// RunFact is one workflow run of a commit as a delivery described it. Only the
// run's own state is kept, never its jobs.
type RunFact struct {
	Forge  Forge
	Repo   string
	Commit string
	RunID  int64
	// Attempt is the run's attempt, 0 where the delivery didn't say.
	Attempt    int64
	Status     CheckStatus
	Conclusion CheckConclusion
}

// Held reports whether the run waits for someone to approve it, so it has not
// started and no check run says it exists.
func (r RunFact) Held() bool {
	return r.Status == CheckStatusWaiting || r.Conclusion == conclusionActionRequired
}

// supersedes reports whether r should replace the run held, which arrived
// earlier. A later attempt wins. A held run is replaced only by a state that is
// further along and not itself held, since approving it starts it, while a
// queued or waiting delivery of the same attempt may be older or a redelivery.
// Otherwise a run only moves forward, so a delivery
// that arrives out of order never takes it back.
func (r RunFact) supersedes(held RunFact) bool {
	switch {
	case r.Attempt != held.Attempt:
		return r.Attempt > held.Attempt
	case held.Held():
		return !r.Held() && r.Status.rank() >= 1
	case r.Held():
		return held.Status.rank() < 2
	default:
		return r.Status.rank() >= held.Status.rank()
	}
}

// RunDisagreement is a run a read described differently from the ledger. Field
// is "run" when the read has a run the ledger doesn't, and "status" when the
// ledger is further along than the read.
type RunDisagreement struct {
	Forge        Forge
	Repo, Commit string
	RunID        int64
	Field        string
	Ledger, Read string
	At           time.Time
}

type runCommitKey struct {
	forge        Forge
	repo, commit string
}

type storedRun struct {
	RunFact
	at time.Time
	// agreed is set once a read was counted as agreeing with this run, so that a
	// run every later read of the commit meets again is one piece of evidence.
	// See compareWhole.
	agreed bool
}

type runCommit struct {
	runs map[int64]storedRun
	// touched is when a delivery last named the commit.
	touched time.Time
	// truncated is set once a run was dropped to stay within the bound: the
	// ledger no longer knows every run.
	truncated bool
	// doubtAt is when a read last disagreed, and zero when none has since a
	// read agreed.
	doubtAt time.Time
}

// runLedger holds the runs of recent commits and the disagreements found. The
// zero value is ready.
type runLedger struct {
	mu      sync.Mutex
	commits map[runCommitKey]*runCommit
	found   []RunDisagreement
}

func newRunCommitKey(forge Forge, repo, commit string) runCommitKey {
	return runCommitKey{forge, repo, strings.ToLower(commit)}
}

// expire drops the commits a day old. The caller holds l.mu.
func (l *runLedger) expire(at time.Time) {
	for k, c := range l.commits {
		if at.Sub(c.touched) >= heldFactLife {
			delete(l.commits, k)
		}
	}
}

// record keeps f unless a run of its id that is further along is held. A run
// without an id says nothing to key it by and is not kept.
func (l *runLedger) record(f RunFact, at time.Time) {
	if f.RunID <= 0 {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()

	l.expire(at)
	if l.commits == nil {
		l.commits = map[runCommitKey]*runCommit{}
	}
	key := newRunCommitKey(f.Forge, f.Repo, f.Commit)
	c := l.commits[key]
	if c == nil {
		c = &runCommit{runs: map[int64]storedRun{}}
		l.commits[key] = c
	}
	c.touched = at
	if held, ok := c.runs[f.RunID]; !ok || f.supersedes(held.RunFact) {
		// A delivery again of what is held is no new evidence.
		c.runs[f.RunID] = storedRun{RunFact: f, at: at, agreed: ok && held.RunFact == f && held.agreed}
	}
	if len(c.runs) > maxRunsPerCommit {
		c.dropOldest()
	}
	for len(l.commits) > maxRunCommits {
		l.dropOldestCommit()
	}
}

// dropOldest forgets the run heard of least recently and notes that the
// commit's runs are no longer all known.
func (c *runCommit) dropOldest() {
	var oldest int64
	var oldestAt time.Time
	for id, r := range c.runs {
		if oldestAt.IsZero() || r.at.Before(oldestAt) {
			oldest, oldestAt = id, r.at
		}
	}
	delete(c.runs, oldest)
	c.truncated = true
}

// dropOldestCommit forgets the commit named least recently. The caller holds l.mu.
func (l *runLedger) dropOldestCommit() {
	var oldest runCommitKey
	var oldestAt time.Time
	for k, c := range l.commits {
		if oldestAt.IsZero() || c.touched.Before(oldestAt) {
			oldest, oldestAt = k, c.touched
		}
	}
	delete(l.commits, oldest)
}

// runs is the runs held for a commit, by run id.
func (l *runLedger) runs(forge Forge, repo, commit string, at time.Time) []RunFact {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.expire(at)
	c := l.commits[newRunCommitKey(forge, repo, commit)]
	if c == nil {
		return nil
	}
	out := make([]RunFact, 0, len(c.runs))
	for _, r := range c.runs {
		out = append(out, r.RunFact)
	}
	slices.SortFunc(out, func(a, b RunFact) int { return int(a.RunID - b.RunID) })

	return out
}

// complete reports whether the ledger knows every run of a commit: it has
// heard of one, none is held for approval, none was dropped to stay in bounds,
// and no read has disagreed since one agreed.
func (l *runLedger) complete(forge Forge, repo, commit string, at time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.expire(at)
	c := l.commits[newRunCommitKey(forge, repo, commit)]
	if c == nil || len(c.runs) == 0 || c.truncated || !c.doubtAt.IsZero() {
		return false
	}
	for _, r := range c.runs {
		if r.Held() {
			return false
		}
	}

	return true
}

// compare sets the checks a read listed for commit against the runs held. The
// read began at began and was applied at at. A run heard of since the read began
// may be newer than what it saw, so it is left out. A run the read has jobs for
// and the ledger never heard of means a delivery was lost, and so does a ledger
// that is further along than the read. A held run no read lists is expected,
// since it has no jobs. It returns what it recorded.
func (l *runLedger) compare(forge Forge, repo, commit string, read []Check, began, at time.Time) []RunDisagreement {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.expire(at)
	key := newRunCommitKey(forge, repo, commit)
	c := l.commits[key]
	slowest := map[int64]CheckStatus{}
	for _, chk := range read {
		if chk.RunID == 0 || !chk.Status.known() {
			continue
		}
		if s, ok := slowest[chk.RunID]; !ok || chk.Status.rank() < s.rank() {
			slowest[chk.RunID] = chk.Status
		}
	}
	if len(slowest) == 0 {
		return nil
	}
	var found []RunDisagreement
	for id, status := range slowest {
		d := RunDisagreement{Forge: forge, Repo: repo, Commit: commit, RunID: id, Read: string(status), At: at}
		var held storedRun
		var ok bool
		if c != nil {
			held, ok = c.runs[id]
		}
		switch {
		case !ok:
			d.Field = "run"
		case !held.at.Before(began):
			continue
		case held.Status.rank() > status.rank():
			d.Field, d.Ledger = "status", string(held.Status)
		default:
			continue
		}
		found = append(found, d)
	}
	slices.SortFunc(found, func(a, b RunDisagreement) int { return int(a.RunID - b.RunID) })
	l.settle(key, c, found, began, at)

	return found
}

// settle records what a read found. A read that found a difference puts the
// commit in doubt. One that began after the doubt and found none lifts it.
func (l *runLedger) settle(key runCommitKey, c *runCommit, found []RunDisagreement, began, at time.Time) {
	for _, d := range found {
		slog.Info("run ledger disagrees with a read", "forge", d.Forge, "repo", d.Repo, "run", d.RunID,
			"field", d.Field, "ledger", d.Ledger, "read", d.Read)
	}
	if len(found) > 0 {
		if c == nil {
			if l.commits == nil {
				l.commits = map[runCommitKey]*runCommit{}
			}
			c = &runCommit{runs: map[int64]storedRun{}, touched: at}
			l.commits[key] = c
			for len(l.commits) > maxRunCommits {
				l.dropOldestCommit()
			}
		}
		c.doubtAt = at
	} else if c != nil && began.After(c.doubtAt) {
		c.doubtAt = time.Time{}
	}
	l.found = append(l.found, found...)
	if over := len(l.found) - maxRunDisagreements; over > 0 {
		l.found = slices.Clone(l.found[over:])
	}
}

// disagreements is what was recorded and is not a day old at at.
func (l *runLedger) disagreements(at time.Time) []RunDisagreement {
	l.mu.Lock()
	defer l.mu.Unlock()

	return slices.DeleteFunc(slices.Clone(l.found), func(d RunDisagreement) bool { return at.Sub(d.At) >= heldFactLife })
}

// RecordRun keeps what a workflow run delivery said about a run of a commit,
// and marks the commit's rows where that delivery is proven enough (see
// doubtFromRun).
func (a *Aggregator) RecordRun(f RunFact) {
	a.runLedger.record(f, a.now())
	a.doubtFromRun(f)
}

// Runs is the runs the ledger holds for a commit, by run id.
func (a *Aggregator) Runs(forge Forge, repo, commit string) []RunFact {
	return a.runLedger.runs(forge, repo, commit, a.now())
}

// RunsKnownComplete reports whether the server knows every workflow run of a
// commit: false while one is held for approval, while a read has disagreed with
// the ledger, when a run was dropped to stay in bounds, when none was ever
// heard of, and always for a forge that sends no run deliveries.
func (a *Aggregator) RunsKnownComplete(forge Forge, repo, commit string) bool {
	return checksViaWebhook(forge) && a.runLedger.complete(forge, repo, commit, a.now())
}

// CompareRuns sets a read of a commit's checks against the runs the ledger
// holds for it. began is when the read started. It changes nothing shown.
func (a *Aggregator) CompareRuns(forge Forge, repo, commit string, read []Check, began time.Time) {
	a.runLedger.compare(forge, repo, commit, read, began, a.now())
}

// RunDisagreements is what comparing the ledger with reads found, newest last,
// capped by age and count.
func (a *Aggregator) RunDisagreements() []RunDisagreement {
	return a.runLedger.disagreements(a.now())
}
