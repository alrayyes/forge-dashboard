package api

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
)

// manifestStateTTL is how long a started app creation waits for GitHub's
// redirect. It matches how long GitHub keeps the temporary code.
const manifestStateTTL = time.Hour

// manifestAttempt is what the board remembers about one started creation. It
// lives on the server only: nothing in the callback's query says where to go
// back to or whether the webhook was asked for.
type manifestAttempt struct {
	session [sha256.Size]byte
	to      oauth.ReturnTo
	webhook bool
	expires time.Time
}

// manifestStates holds the pending creations in memory. A state is random,
// works once, belongs to the session that started it and expires. A restart
// drops them, which only costs the owner a second click.
type manifestStates struct {
	now func() time.Time

	mu      sync.Mutex
	pending map[string]manifestAttempt
}

func newManifestStates(now func() time.Time) *manifestStates {
	if now == nil {
		now = time.Now
	}

	return &manifestStates{now: now, pending: map[string]manifestAttempt{}}
}

// begin issues a state for the session and says when it expires.
func (m *manifestStates) begin(sessionToken string, to oauth.ReturnTo, webhook bool) (string, time.Time) {
	state := rand.Text()

	m.mu.Lock()
	defer m.mu.Unlock()

	now := m.now()
	for key, a := range m.pending {
		if !now.Before(a.expires) {
			delete(m.pending, key)
		}
	}

	expires := now.Add(manifestStateTTL)
	m.pending[state] = manifestAttempt{session: sha256.Sum256([]byte(sessionToken)), to: to, webhook: webhook, expires: expires}

	return state, expires
}

// take uses the attempt for state up. A state that is unknown, expired, used
// or started in another session answers false; the last leaves it pending, so
// the session that started it can still finish. The comparison runs against
// every pending state in constant time.
func (m *manifestStates) take(sessionToken, state string) (manifestAttempt, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()

	var (
		found manifestAttempt
		key   string
		ok    bool
	)

	for candidate, a := range m.pending {
		if subtle.ConstantTimeCompare([]byte(candidate), []byte(state)) == 1 {
			found, key, ok = a, candidate, true
		}
	}

	if !ok {
		return manifestAttempt{}, false
	}

	if !m.now().Before(found.expires) {
		delete(m.pending, key)

		return manifestAttempt{}, false
	}

	mine := sha256.Sum256([]byte(sessionToken))
	if subtle.ConstantTimeCompare(mine[:], found.session[:]) != 1 {
		return manifestAttempt{}, false
	}

	delete(m.pending, key)

	return found, true
}
