package dashboard

import (
	"slices"
	"sync"
	"time"
)

// keptChecksWindow is how long a read of a pull request's checks may be answered
// again without asking the forge. It bounds what no delivery can invalidate: a
// forge that sends no event for a status, or a run no event was sent for.
const keptChecksWindow = time.Minute

// maxKeptChecks bounds the copies held, so the store cannot grow with every
// pull request a person opens. The oldest read goes first.
const maxKeptChecks = 64

// CheckBasis is what a read of a pull request's checks was made against: the
// head commit and a signature of the board row, the words that decide the read
// may have changed. A copy answers only for the basis it was read against.
type CheckBasis struct {
	Head      string
	Signature string
}

// KeptChecks is the kept copy of a pull request's checks and when its read began.
type KeptChecks struct {
	Checks []Check
	ReadAt time.Time
}

type keptChecksKey struct {
	forge  Forge
	repo   string
	number int
}

type keptChecksCopy struct {
	basis  CheckBasis
	checks []Check
	began  time.Time
}

// keptChecksStore holds the last read of each pull request's checks, in memory
// only: the deliveries that invalidate it are in memory too, so a copy that
// outlived a restart could not know what arrived while the server was down. The
// zero value is ready.
type keptChecksStore struct {
	mu   sync.Mutex
	held map[keptChecksKey]keptChecksCopy
}

// KeepChecks keeps the read of a pull request's checks that began at began and
// was made against basis. A read with no head commit is not kept, since nothing
// could say it went out of date.
func (a *Aggregator) KeepChecks(forge Forge, repo string, number int, basis CheckBasis, checks []Check, began time.Time) {
	if basis.Head == "" {
		return
	}
	s := &a.keptChecks
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.held == nil {
		s.held = map[keptChecksKey]keptChecksCopy{}
	}
	s.held[keptChecksKey{forge, repo, number}] = keptChecksCopy{basis: basis, checks: slices.Clone(checks), began: began}
	for len(s.held) > maxKeptChecks {
		var oldest keptChecksKey
		var oldestAt time.Time
		for k, v := range s.held {
			if oldestAt.IsZero() || v.began.Before(oldestAt) {
				oldest, oldestAt = k, v.began
			}
		}
		delete(s.held, oldest)
	}
}

// KeptChecks is the kept read of a pull request's checks when it is still good,
// and false, a miss, in every other case. It is good when it was read against
// this basis, no more than keptChecksWindow ago, and no check, workflow run or
// status delivery named its head commit since the read began. A forge whose
// check events don't arrive by webhook never has a good copy. A delivery in the
// same instant counts as since, so doubt is a miss. The checks returned are a
// copy.
func (a *Aggregator) KeptChecks(forge Forge, repo string, number int, basis CheckBasis) (KeptChecks, bool) {
	s := &a.keptChecks
	s.mu.Lock()
	held, ok := s.held[keptChecksKey{forge, repo, number}]
	s.mu.Unlock()
	if !ok || basis.Head == "" || held.basis != basis {
		return KeptChecks{}, false
	}
	if a.now().Sub(held.began) >= keptChecksWindow {
		return KeptChecks{}, false
	}
	if !checksViaWebhook(forge) {
		// No event reports a change of status there, so nothing could
		// invalidate a copy before the window ends: always read live.
		return KeptChecks{}, false
	}
	if last, seen := a.lastDeliveryNaming(forge, repo, basis.Head); seen && !last.Before(held.began) {
		return KeptChecks{}, false
	}

	return KeptChecks{Checks: slices.Clone(held.checks), ReadAt: held.began}, true
}

// RecordCommitDelivery notes that a delivery named commit sha of forge/repo and
// says nothing about which event class arrives. It is kept apart from check
// deliveries, so LastCheckDelivery and the CI poll never see it. A workflow run delivery is one:
// it can report a run no check run was sent for, so a kept read of the commit's
// checks is out of date, but it proves nothing about check deliveries. The
// caller has already tied sha to the signed body.
func (a *Aggregator) RecordCommitDelivery(forge Forge, repo, sha string) {
	a.RecordRunDelivery(forge, repo, sha, 0)
}

// RecordRunDelivery is RecordCommitDelivery for a delivery that names the
// workflow run it is about, so a kept list can tell a run it lists from one it
// has never seen (#8265). A runID of 0 names none.
func (a *Aggregator) RecordRunDelivery(forge Forge, repo, sha string, runID int64) {
	key := commitKey{forge, a.credentialFor(forge), repo, sha}
	at := a.now()
	a.seen.markRun(key, at)
	a.seen.markRunNamed(key, runID, at)
}

// lastDeliveryNaming is the later of the last check delivery and the last
// workflow run delivery that named the commit.
func (a *Aggregator) lastDeliveryNaming(forge Forge, repo, sha string) (time.Time, bool) {
	key := commitKey{forge, a.credentialFor(forge), repo, sha}
	check, checkSeen := a.seen.getCommit(key)
	run, runSeen := a.seen.getRun(key)
	if runSeen && (!checkSeen || run.After(check)) {
		return run, true
	}

	return check, checkSeen
}
