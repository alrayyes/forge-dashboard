package api

import (
	"crypto/sha256"
	"crypto/subtle"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// heldAppStore keeps the GitHub App entered or created during a setup hold,
// until the sign-in with it makes its account the owner. It belongs to that
// hold alone: it is in memory, as a hold doesn't outlive the server, and no
// other hold, and no board that is claimed some other way, ever sees it.
type heldAppStore struct {
	mu   sync.Mutex
	hold [sha256.Size]byte
	app  *settings.GitHubApp
	// lapse forgets app when its hold runs out.
	lapse *time.Timer
}

// get returns the App of the hold secret belongs to.
func (s *heldAppStore) get(secret string) (settings.GitHubApp, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.belongs(secret) {
		return settings.GitHubApp{}, false
	}

	return *s.app, true
}

// add keeps app for the hold until until, unless it already has one.
func (s *heldAppStore) add(secret string, app settings.GitHubApp, until time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.belongs(secret) {
		return false
	}
	s.forget()
	held := &app
	s.hold, s.app = sha256.Sum256([]byte(secret)), held
	s.lapse = time.AfterFunc(time.Until(until), func() {
		s.mu.Lock()
		defer s.mu.Unlock()

		// Another hold's App may have taken its place.
		if s.app == held {
			s.forget()
		}
	})

	return true
}

func (s *heldAppStore) drop(secret string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.belongs(secret) {
		s.forget()
	}
}

// dropAll forgets the App of any hold, for a board that has an owner now.
func (s *heldAppStore) dropAll() {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.forget()
}

// forget is called with mu held.
func (s *heldAppStore) forget() {
	if s.lapse != nil {
		s.lapse.Stop()
	}
	s.app, s.lapse = nil, nil
}

// belongs is called with mu held.
func (s *heldAppStore) belongs(secret string) bool {
	mine := sha256.Sum256([]byte(secret))

	return s.app != nil && subtle.ConstantTimeCompare(mine[:], s.hold[:]) == 1
}
