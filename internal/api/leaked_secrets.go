package api

import (
	"context"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/advisorycache"
)

// leakedSecretsRetryAfter is how long a count that has never been read waits
// before the next render starts another read. Without it a failing forge would
// start a read on every snapshot render until the first one succeeded.
const leakedSecretsRetryAfter = 30 * time.Second

// leakedSecretsReadBudget bounds one background read of every followed
// repository's open secret scanning alerts.
const leakedSecretsReadBudget = 2 * time.Minute

// leakedSecrets is the number of open leaked secrets the nav counts carry
// (#8321): a fact beside the pull request numbers, so the Branches key needs
// no read of its own. It is only a count. It holds no alert, and the alerts
// themselves stay behind GET /api/v1/secret-alerts for a session.
//
// A snapshot render never waits on the forge: it answers the last count at
// once and, when that count is older than the advisory cache's lifetime or a
// delivery moved the secret revision since, starts one background read that
// republishes the board when the count changed. The read is the cache-backed
// one the secret-alerts endpoint makes, so a webhook delivery costs one
// repository's read and anything else is served from memory. The zero value
// is ready to use.
type leakedSecrets struct {
	mu       sync.Mutex
	count    int
	known    bool
	revision uint64
	readAt   time.Time
	reading  bool
	now      func() time.Time
}

func (l *leakedSecrets) clock() time.Time {
	if l.now != nil {
		return l.now()
	}

	return time.Now()
}

// current is the last count, and starts a read when it may be out of date.
// revision is the snapshot's SecretAlertsRevision. A nil receiver counts none.
func (l *leakedSecrets) current(deps Deps, revision uint64) int {
	if l == nil {
		return 0
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.stale(revision) && !l.reading && deps.Service != nil {
		l.reading = true
		go l.read(deps)
	}

	return l.count
}

// stale says whether a read is due. A moved revision always is. Otherwise the
// count waits out the advisory cache's lifetime, or, when it has never been
// read, the short retry delay. The caller holds l.mu.
func (l *leakedSecrets) stale(revision uint64) bool {
	if l.revision != revision {
		return true
	}
	age := l.clock().Sub(l.readAt)
	if !l.known {
		return age >= leakedSecretsRetryAfter
	}

	return age >= advisorycache.TTL
}

// record stores one read's outcome and says whether the number moved, which
// is the only time the board is republished. A failed read keeps the last
// count but still notes the revision and time it was tried at.
func (l *leakedSecrets) record(revision uint64, count int, ok bool) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	changed := false
	if ok {
		changed = !l.known || l.count != count
		l.count, l.known = count, true
	}
	l.revision, l.readAt = revision, l.clock()

	return changed
}

// read asks until the count matches the revision it was asked at, then
// republishes the board if the number moved.
func (l *leakedSecrets) read(deps Deps) {
	base := deps.AppContext
	if base == nil {
		base = context.Background()
	}
	ctx, cancel := context.WithTimeout(base, leakedSecretsReadBudget)
	defer cancel()

	changed := false
	for {
		revision := deps.Service.Get().SecretAlertsRevision
		alerts, _, serr := readFollowedSecretAlerts(ctx, deps)

		moved := l.record(revision, len(alerts), serr == nil && ctx.Err() == nil)
		changed = changed || moved

		l.mu.Lock()
		again := ctx.Err() == nil && deps.Service.Get().SecretAlertsRevision != revision
		if !again {
			l.reading = false
		}
		l.mu.Unlock()

		if !again {
			break
		}
	}
	if changed {
		deps.Service.Republish()
	}
}
