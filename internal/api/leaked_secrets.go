package api

import (
	"context"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/advisorycache"
)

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
	stale := !l.known || l.revision != revision || l.clock().Sub(l.readAt) >= advisorycache.TTL
	if stale && !l.reading && deps.Service != nil {
		l.reading = true
		go l.read(deps)
	}

	return l.count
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
		alerts, serr := readFollowedSecretAlerts(ctx, deps)

		l.mu.Lock()
		first := !l.known
		if serr == nil && ctx.Err() == nil {
			changed = changed || first || l.count != len(alerts)
			l.count, l.known = len(alerts), true
		}
		l.revision, l.readAt = revision, l.clock()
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
