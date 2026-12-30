package dashboard

import (
	"cmp"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// A check fact is what a check delivery says about one check of a commit, in no
// forge's words. It is compared with what later reads of the same checks say
// and recorded when they disagree. It is never shown: no row, count or stream
// message is written from it, so what people see is as before.

// Bounds on what is kept. A fact is held at most heldFactLife, like any other
// fact that reaches no row.
const (
	maxCheckFacts         = 2000
	maxCheckDisagreements = 200
)

// CheckFact is a check or workflow run reported for a commit. A field the
// delivery did not say is its zero value, and is never filled in from a guess.
type CheckFact struct {
	Forge  Forge  `json:"forge"`
	Repo   string `json:"repo"`
	Commit string `json:"commit"`
	// Source is who reports it, as an opaque word: "workflow" for a run of the
	// forge's own Actions, "app:<name>" for another app.
	Source string `json:"source"`
	Name   string `json:"name"`
	// Event is what started the run. Empty where the delivery doesn't say.
	Event string `json:"event,omitempty"`
	// RunID and Attempt are the workflow run and its attempt. 0 where the
	// delivery doesn't say, which counts as no attempt.
	RunID   int64 `json:"runId,omitempty"`
	Attempt int64 `json:"attempt,omitempty"`
	// CheckID is the forge's own id for this one check. A rerun of a check that
	// has no run, such as another app's, is a new check with a greater id.
	CheckID int64 `json:"checkId,omitempty"`
	// URL is the check's own page, in the words a read of it gives. JobID is the
	// workflow job's id, set for a job of the forge's own Actions only.
	// StartedAt and CompletedAt are when the delivery said it started and
	// finished. Each is its zero value, nil for a time, where the delivery said
	// nothing.
	URL         string     `json:"url,omitempty"`
	JobID       int64      `json:"jobId,omitempty"`
	StartedAt   *time.Time `json:"startedAt,omitempty"`
	CompletedAt *time.Time `json:"completedAt,omitempty"`
	// Workflow, RunName and RunNumber are what the run's own delivery said of
	// the run, written into each of its facts like Event. A read names them in
	// the same words: RunName is the run's name, Workflow the workflow's where
	// the run says it.
	Workflow  string `json:"workflow,omitempty"`
	RunName   string `json:"runName,omitempty"`
	RunNumber int64  `json:"runNumber,omitempty"`

	Status     CheckStatus     `json:"status"`
	Conclusion CheckConclusion `json:"conclusion,omitempty"`
}

// CheckSourceStatus is the Source of a commit status: a check with no run and no
// job, which a read lists by name alone.
const CheckSourceStatus = "status"

type checkFactKey struct {
	forge                                Forge
	repo, commit, source, name, starting string
	run                                  int64
}

// lossScope is the commit whose list a fact dropped for a same-named job
// leaves incomplete.
type lossScope struct {
	forge        Forge
	repo, commit string
}

func (f CheckFact) key() checkFactKey {
	return checkFactKey{f.Forge, f.Repo, strings.ToLower(f.Commit), f.Source, f.Name, f.Event, f.RunID}
}

// known reports whether s is one of the four words a check's state moves
// through. A read the server could not grade (unknown) or that has no status
// says nothing to compare.
func (s CheckStatus) known() bool {
	switch s {
	case CheckStatusQueued, CheckStatusWaiting, CheckStatusInProgress, CheckStatusCompleted:
		return true
	default:
		return false
	}
}

// rank is how far along a status is.
func (s CheckStatus) rank() int {
	switch s {
	case CheckStatusCompleted:
		return 2
	case CheckStatusInProgress:
		return 1
	default:
		return 0
	}
}

// newer orders two facts of one run: a later job wins (a rerun is a new job,
// whether or not its attempt is said), then a later attempt, then a later check
// (a rerun of one with no run), then a state further along, then, so that arrival
// order never matters, the greater word.
func (f CheckFact) newer(than CheckFact) bool {
	return cmp.Or(
		cmp.Compare(f.JobID, than.JobID),
		cmp.Compare(f.Attempt, than.Attempt),
		cmp.Compare(f.CheckID, than.CheckID),
		cmp.Compare(f.Status.rank(), than.Status.rank()),
		cmp.Compare(f.Conclusion, than.Conclusion),
		cmp.Compare(f.Status, than.Status),
	) > 0
}

type storedCheckFact struct {
	CheckFact
	at time.Time
	// agreed is set once a read has been counted as agreeing with this fact, so
	// that a fact a read meets again, as every later read of the commit does,
	// is one piece of evidence and not many. A fact that moves on is stored
	// anew and can be counted again.
	agreed bool
	// differed is the same for a difference.
	differed bool
}

// CheckDisagreement is a check a read described differently from the fact held
// for it. SameVersion is false when they are about different attempts of the
// run, which is counted apart.
type CheckDisagreement struct {
	Kind        FactKind
	Forge       Forge
	Repo        string
	Commit      string
	Name        string
	Field       string
	Fact, Read  string
	SameVersion bool
	At          time.Time
}

// checkLedger holds check facts and the disagreements found. The zero value is
// ready.
type checkLedger struct {
	mu    sync.Mutex
	held  map[checkFactKey]storedCheckFact
	found []CheckDisagreement
	// starts is what is known to have started a run.
	starts map[runKey]storedRunStart
	// lost is the latest arrival of a fact that was dropped to make room or
	// because it aged out. A list brought up to date from the facts since a read
	// can't be shown complete when a fact of that time or later may have been
	// one of them.
	lost time.Time
	// lostSameName is the same for a fact dropped for a same-named job, which
	// says nothing of any other commit's list (#9251).
	lostSameName map[lossScope]time.Time
	// log takes each comparison, and is what trust rests on. credential
	// names the connection the reads are made with; nil names none.
	log        *comparisonLog
	credential func(Forge) string
}

// trustedAgreements is how many agreeing comparisons a forge's check facts
// need, with no same-attempt difference, before they are shown.
const trustedAgreements = 20

// trusted says whether the record so far proves forge's check facts reliable.
func (l *checkLedger) trusted(forge Forge) bool {
	return l.comparisons().proven(forge, FactCheck)
}

// comparisons is the ledger's log, made on first use so a zero ledger is ready.
func (l *checkLedger) comparisons() *comparisonLog {
	l.mu.Lock()
	defer l.mu.Unlock()

	return l.comparisonsLocked()
}

func (l *checkLedger) comparisonsLocked() *comparisonLog {
	if l.log == nil {
		l.log = &comparisonLog{}
	}

	return l.log
}

// add counts one comparison of a check fact. The caller holds l.mu.
func (l *checkLedger) add(forge Forge, field string, differs bool) {
	credential := ""
	if l.credential != nil {
		credential = l.credential(forge)
	}
	l.comparisonsLocked().add(credential, comparisonKey{forge, FactCheck}, field, differs)
}

// record keeps f, unless a fact of its key that is further along is held.
// Duplicates change nothing.
func (l *checkLedger) record(f CheckFact, at time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.expire(at)
	if l.held == nil {
		l.held = map[checkFactKey]storedCheckFact{}
	}
	if s, ok := l.starts[runKey{f.Forge, f.Repo, f.RunID}]; ok {
		f.setRun(s.RunStart)
	} else if f.Event == "" {
		if held, ok := l.heldSibling(f); ok {
			f.Event, f.Workflow, f.RunName, f.RunNumber = held.Event, held.Workflow, held.RunName, held.RunNumber
		}
	}
	l.put(storedCheckFact{CheckFact: f, at: at})
	for len(l.held) > maxCheckFacts {
		var oldest checkFactKey
		var oldestAt time.Time
		for k, v := range l.held {
			if oldestAt.IsZero() || v.at.Before(oldestAt) {
				oldest, oldestAt = k, v.at
			}
		}
		delete(l.held, oldest)
		l.lost = latestOf(l.lost, oldestAt)
	}
}

// heldSibling is the held fact that is f but for what started its run, which
// carries what the run said. A run's start can be forgotten before the facts
// filled from it. The caller holds l.mu.
func (l *checkLedger) heldSibling(f CheckFact) (CheckFact, bool) {
	want := f.key()
	for k, v := range l.held {
		k.starting = want.starting
		if k == want {
			return v.CheckFact, true
		}
	}

	return CheckFact{}, false
}

// put holds v unless a fact of its key that is as far along is held, so a
// duplicate keeps its first arrival and whether it was counted. Two jobs of one
// name share a key, so the one not held is lost to its commit's list. The
// caller holds l.mu.
func (l *checkLedger) put(v storedCheckFact) {
	old, ok := l.held[v.key()]
	loser := v
	if !ok || v.newer(old.CheckFact) {
		l.held[v.key()] = v
		loser = old
	}
	if ok && old.JobID != v.JobID {
		if l.lostSameName == nil {
			l.lostSameName = map[lossScope]time.Time{}
		}
		scope := lossScope{v.Forge, v.Repo, strings.ToLower(v.Commit)}
		l.lostSameName[scope] = latestOf(l.lostSameName[scope], loser.at)
	}
}

// expire drops what is a day old. The caller holds l.mu.
func (l *checkLedger) expire(at time.Time) {
	for k, v := range l.held {
		if at.Sub(v.at) >= heldFactLife {
			delete(l.held, k)
			l.lost = latestOf(l.lost, v.at)
		}
	}
	for k, v := range l.starts {
		if at.Sub(v.at) >= heldFactLife {
			delete(l.starts, k)
		}
	}
	// A list read before a loss this old is past patching anyway.
	for k, lostAt := range l.lostSameName {
		if at.Sub(lostAt) >= patchedChecksWindow {
			delete(l.lostSameName, k)
		}
	}
}

// latestOf is the later of two times.
func latestOf(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}

	return a
}

// facts is what is held, in a fixed order.
func (l *checkLedger) facts() []CheckFact {
	l.mu.Lock()
	defer l.mu.Unlock()

	out := make([]CheckFact, 0, len(l.held))
	for _, v := range l.held {
		out = append(out, v.CheckFact)
	}
	slices.SortFunc(out, compareFacts)

	return out
}

// compareFacts is the fixed order facts are listed in.
func compareFacts(a, b CheckFact) int {
	return cmp.Or(cmp.Compare(a.Name, b.Name), cmp.Compare(a.RunID, b.RunID), cmp.Compare(a.Source, b.Source),
		cmp.Compare(a.Event, b.Event), cmp.Compare(a.Commit, b.Commit))
}

// compare sets the checks a read listed for commit against the facts held. The
// read began at began and was applied at at. Only a fact that arrived before the
// read began is compared: a later one may be newer than what the read saw. A
// fact that is behind the read has only moved forward, and is not a
// disagreement.
func (l *checkLedger) compare(forge Forge, repo, commit string, read []Check, began, at time.Time) {
	// Deferred first, so it saves after mu is released.
	defer l.comparisons().flush()
	l.mu.Lock()
	defer l.mu.Unlock()

	l.expire(at)
	var found []CheckDisagreement
	for _, c := range read {
		if !c.Status.known() {
			continue
		}
		key, f, ok := l.matching(forge, repo, commit, c, began)
		if !ok {
			continue
		}
		field, factSaid, readSaid := differs(f, c)
		switch {
		case field != "":
			same := sameAttempt(f, c)
			found = append(found, CheckDisagreement{
				Kind: FactCheck, Forge: forge, Repo: repo, Commit: commit, Name: c.Name,
				Field: field, Fact: factSaid, Read: readSaid, SameVersion: same, At: at,
			})
			if same && f.Source != CheckSourceStatus {
				l.differ(key, forge, field)
			}
		case f.Source != CheckSourceStatus && sameAttempt(f, c) && says(f, c):
			l.agree(key, forge)
		}
	}
	for _, d := range found {
		slog.Info("check fact disagrees with a read", "forge", d.Forge, "repo", d.Repo, "check", d.Name,
			"field", d.Field, "fact", d.Fact, "read", d.Read, "same_version", d.SameVersion)
	}
	l.found = append(l.found, found...)
	if over := len(l.found) - maxCheckDisagreements; over > 0 {
		l.found = slices.Clone(l.found[over:])
	}
}

// sameAttempt reports whether f and c are about one attempt of the run. Where
// either leaves the attempt out, their job ids tell, since a rerun is a new job.
func sameAttempt(f CheckFact, c Check) bool {
	if f.Attempt != 0 && c.RunAttempt != 0 {
		return f.Attempt == c.RunAttempt
	}

	return f.JobID == 0 || c.JobID == 0 || f.JobID == c.JobID
}

// differs names the field on which read c says otherwise than fact f, and what
// each said, or "" when it doesn't. A fact behind the read has only moved
// forward.
func differs(f CheckFact, c Check) (field, fact, read string) {
	switch {
	case f.Status.rank() > c.Status.rank():
		return "status", string(f.Status), string(c.Status)
	case f.Status.rank() == c.Status.rank() && f.Status.rank() == 2 &&
		f.Conclusion != "" && c.Conclusion != "" && f.Conclusion != c.Conclusion:
		return "conclusion", string(f.Conclusion), string(c.Conclusion)
	default:
		return differsInNewFields(f, c)
	}
}

// differsInNewFields is differs for the fields a check delivery added. A field
// either side left out proves nothing.
//
// The page, job and times belong to one attempt, and a fact is held under a key
// that doesn't name it, so they are compared only for an attempt both name and
// agree on.
func differsInNewFields(f CheckFact, c Check) (field, fact, read string) {
	words := []struct {
		field     string
		fact, got string
	}{
		{"workflow", f.Workflow, c.Workflow},
		{"runName", f.RunName, c.RunName},
		{"runNumber", numberWord(f.RunNumber), numberWord(c.RunNumber)},
	}
	if f.Attempt != 0 && f.Attempt == c.RunAttempt {
		if field, fact, read = timesDiffer(f, c); field != "" {
			return field, fact, read
		}
		words = append([]struct {
			field     string
			fact, got string
		}{{"url", f.URL, c.URL}, {"jobId", numberWord(f.JobID), numberWord(c.JobID)}}, words...)
	}
	for _, w := range words {
		if w.fact != "" && w.got != "" && w.fact != w.got {
			return w.field, w.fact, w.got
		}
	}

	return "", "", ""
}

// numberWord is n as a word, "" for 0, which a delivery or read didn't say.
func numberWord(n int64) string {
	if n == 0 {
		return ""
	}

	return strconv.FormatInt(n, 10)
}

// timesDiffer names the time on which f and c both say something and not the
// same instant.
func timesDiffer(f CheckFact, c Check) (field, fact, read string) {
	for _, w := range []struct {
		field     string
		fact, got *time.Time
	}{{"startedAt", f.StartedAt, c.StartedAt}, {"completedAt", f.CompletedAt, c.CompletedAt}} {
		if w.fact != nil && w.got != nil && !w.fact.Equal(*w.got) {
			return w.field, w.fact.UTC().Format(time.RFC3339), w.got.UTC().Format(time.RFC3339)
		}
	}

	return "", "", ""
}

// says reports whether read c said what fact f said: the same status word, and
// for a finished check the same conclusion, which both must have given. A read
// that leaves a field out proves nothing about it.
func says(f CheckFact, c Check) bool {
	if f.Status != c.Status {
		return false
	}

	return f.Status != CheckStatusCompleted || f.Conclusion != "" && f.Conclusion == c.Conclusion
}

// agree counts a read as agreeing with the fact held under key, once. The
// caller holds l.mu.
func (l *checkLedger) agree(key checkFactKey, forge Forge) {
	stored := l.held[key]
	if stored.agreed {
		return
	}
	stored.agreed = true
	l.held[key] = stored
	l.add(forge, "", false)
}

// differ counts a read as differing from the fact held under key, once. The
// caller holds l.mu.
func (l *checkLedger) differ(key checkFactKey, forge Forge, field string) {
	stored := l.held[key]
	if stored.differed {
		return
	}
	stored.differed = true
	l.held[key] = stored
	l.add(forge, field, true)
}

// matching is the fact held for the check c names that arrived before began:
// the newest by attempt and state if several do.
func (l *checkLedger) matching(forge Forge, repo, commit string, c Check, began time.Time) (checkFactKey, CheckFact, bool) {
	var best CheckFact
	var bestKey checkFactKey
	var ok bool
	for k, v := range l.held {
		f := v.CheckFact
		if f.Forge != forge || f.Repo != repo || !sameCommit(f.Commit, commit) || f.Name != c.Name ||
			f.RunID != c.RunID || !v.at.Before(began) || !sameSort(f, c) {
			continue
		}
		if !ok || f.newer(best) {
			best, bestKey, ok = f, k, true
		}
	}

	return bestKey, best, ok
}

// sameSort reports whether f and c can be the same check where their names and
// lack of a run don't say: a read gives a commit status no job id, and another
// app's check run one. Their ids don't order against each other.
func sameSort(f CheckFact, c Check) bool {
	if f.Source == CheckSourceStatus {
		return c.JobID == 0
	}

	return f.CheckID == 0 || c.JobID != 0
}

// disagreements is what was recorded and is not a day old at at.
func (l *checkLedger) disagreements(at time.Time) []CheckDisagreement {
	l.mu.Lock()
	defer l.mu.Unlock()

	return slices.DeleteFunc(slices.Clone(l.found), func(d CheckDisagreement) bool { return at.Sub(d.At) >= heldFactLife })
}

// RecordCheckFacts keeps what check deliveries said, to compare with later reads.
// A check that hasn't finished says its commit's runs are going, so the sources
// forget what they remember about the commit, such as a run held for approval
// (#7099): the fetch the delivery causes asks again.
func (a *Aggregator) RecordCheckFacts(facts []CheckFact) {
	var unfinished []Fact
	for _, f := range facts {
		a.checkFacts.record(f, a.now())
		going := Fact{Kind: FactCheck, Forge: f.Forge, Repo: f.Repo, Commit: f.Commit}
		if f.Status != CheckStatusCompleted && !slices.ContainsFunc(unfinished, func(o Fact) bool {
			return o.Forge == going.Forge && o.Repo == going.Repo && o.Commit == going.Commit
		}) {
			unfinished = append(unfinished, going)
		}
	}
	for _, f := range unfinished {
		a.forget(f)
	}
}

// CompareChecks sets a read of a pull request's checks against the check facts
// held for its head commit. began is when the read started. It changes nothing
// shown, and does nothing when no stored pull request has that number.
func (a *Aggregator) CompareChecks(forge Forge, repo string, number int, read []Check, began time.Time) {
	for _, pr := range a.Get().PullRequests {
		if pr.Forge == forge && pr.Repo == repo && pr.Number == number {
			a.checkFacts.compare(forge, repo, pr.HeadSHA, read, began, a.now())
			if checksViaWebhook(forge) {
				a.CompareRuns(forge, repo, pr.HeadSHA, read, began)
			} else {
				a.compareRunLevel(forge, repo, pr.HeadSHA, read, began)
			}

			return
		}
	}
}

// CheckDisagreements is what comparing check facts with reads found, newest
// last, capped by age and count.
func (a *Aggregator) CheckDisagreements() []CheckDisagreement {
	return a.checkFacts.disagreements(a.now())
}
