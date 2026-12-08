package api

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"net/http"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
)

// manifestStateTTL is how long a started app creation waits for GitHub's
// redirect. It matches how long GitHub keeps the temporary code.
const manifestStateTTL = time.Hour

// manifestMaxPending bounds the states held at once. A signed-in owner starts
// them, so the bound only guards memory against a loop: past it the oldest is
// dropped, and its owner starts again.
const manifestMaxPending = 32

// manifestAttempt is what the board remembers about one started creation. It
// lives on the server only: nothing in the callback's query says where to go
// back to or whether the webhook was asked for.
type manifestAttempt struct {
	session [sha256.Size]byte
	to      oauth.ReturnTo
	webhook bool
	expires time.Time
	seq     uint64
}

// manifestStates holds the pending creations in memory. A state is random,
// works once, belongs to the session that started it and expires. A restart
// drops them, which only costs the owner a second click.
type manifestStates struct {
	now func() time.Time

	mu      sync.Mutex
	pending map[string]manifestAttempt
	seq     uint64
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

	for len(m.pending) >= manifestMaxPending {
		m.dropOldest()
	}

	m.seq++
	expires := now.Add(manifestStateTTL)
	m.pending[state] = manifestAttempt{session: sha256.Sum256([]byte(sessionToken)), to: to, webhook: webhook, expires: expires, seq: m.seq}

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

// returnFor says where the pending creation named by the request's state goes
// back to, and leaves it pending. It asks for no session, so the answer is only
// the page's name. An unknown or expired state answers ReturnSetup.
func (m *manifestStates) returnFor(r *http.Request) oauth.ReturnTo {
	state := r.URL.Query().Get("state")

	m.mu.Lock()
	defer m.mu.Unlock()

	to := oauth.ReturnSetup

	for candidate, a := range m.pending {
		if subtle.ConstantTimeCompare([]byte(candidate), []byte(state)) == 1 && m.now().Before(a.expires) {
			to = a.to
		}
	}

	return to
}

// dropOldest forgets the pending state begun first. The caller holds the lock.
func (m *manifestStates) dropOldest() {
	var (
		oldest string
		first  uint64
	)

	for key, a := range m.pending {
		if oldest == "" || a.seq < first {
			oldest, first = key, a.seq
		}
	}

	delete(m.pending, oldest)
}
