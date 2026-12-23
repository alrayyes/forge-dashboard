package api

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"

	"github.com/alrayyes/forge-dashboard/internal/advisorycache"
)

// clockAt is a leakedSecrets whose clock the test moves by hand.
func clockAt(now *time.Time) *leakedSecrets {
	return &leakedSecrets{now: func() time.Time { return *now }}
}

func TestLeakedSecrets_AMovedRevisionStartsARead(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	l := clockAt(&now)
	l.record(4, 1, true)

	assert.True(t, l.stale(5))
}

func TestLeakedSecrets_ASameRevisionWaitsOutTheCacheLifetime(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	l := clockAt(&now)
	l.record(4, 1, true)

	before := l.stale(4)
	now = now.Add(advisorycache.TTL)

	assert.Equal(t, []bool{false, true}, []bool{before, l.stale(4)})
}

func TestLeakedSecrets_ARepublishIsOnlyForAChangedCount(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	l := clockAt(&now)

	got := []bool{
		l.record(1, 2, true),  // first read
		l.record(2, 2, true),  // same number
		l.record(3, 3, true),  // moved
		l.record(4, 9, false), // failed read keeps 3
		l.record(5, 3, true),  // same as kept
	}

	assert.Equal(t, []bool{true, false, true, false, false}, got)
}

func TestLeakedSecrets_ANeverKnownCountBacksOffAfterAFailure(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	l := clockAt(&now)
	l.record(0, 0, false)

	now = now.Add(leakedSecretsRetryAfter - time.Second)
	early := l.stale(0)
	now = now.Add(time.Second)

	assert.Equal(t, []bool{false, true}, []bool{early, l.stale(0)})
}
