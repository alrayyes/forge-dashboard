package oauth

import "crypto/subtle"

// ReturnTo names the page a sign-in goes back to. It is chosen when the sign-in
// starts and kept with the attempt on the server, never read from a callback. It
// is one of a fixed list and never a URL.
type ReturnTo string

const (
	// ReturnSetup is the setup page, and the answer when no attempt is known.
	ReturnSetup ReturnTo = "setup"
	// ReturnSettings is the Settings page.
	ReturnSettings ReturnTo = "settings"
	// ReturnAccount is the Account page.
	ReturnAccount ReturnTo = "account"
)

// ReturnFor says where the pending attempt for state goes back to, and leaves
// the attempt pending. An unknown or expired state answers ReturnSetup.
func (f *Flow) ReturnFor(state string) ReturnTo {
	f.mu.Lock()
	defer f.mu.Unlock()

	if _, a, ok := f.find(state); ok {
		return a.returnTo
	}

	return ReturnSetup
}

// Abandon is ReturnFor for a sign-in that will not be completed: it uses the
// attempt up, so its state cannot be replayed.
func (f *Flow) Abandon(state string) ReturnTo {
	if a, ok := f.take(state); ok {
		return a.returnTo
	}

	return ReturnSetup
}

// find is the unexpired attempt issued for state and the key it is held under.
// The comparison runs against every pending state in constant time, so the time
// it takes says nothing about how much of a guess matched. Callers hold f.mu.
func (f *Flow) find(state string) (string, attempt, bool) {
	var (
		found attempt
		key   string
		ok    bool
	)

	for candidate, a := range f.pending {
		if subtle.ConstantTimeCompare([]byte(candidate), []byte(state)) == 1 {
			found, key, ok = a, candidate, true
		}
	}

	if !ok || !f.now().Before(found.expires) {
		return "", attempt{}, false
	}

	return key, found, true
}

// ReturnFor is Flow.ReturnFor for a GitHub sign-in.
func (g *GitHub) ReturnFor(state string) ReturnTo { return g.flow.ReturnFor(state) }

// Abandon is Flow.Abandon for a GitHub sign-in.
func (g *GitHub) Abandon(state string) ReturnTo { return g.flow.Abandon(state) }

// ReturnFor is Flow.ReturnFor for a Forgejo sign-in.
func (f *Forgejo) ReturnFor(state string) ReturnTo { return f.flow.ReturnFor(state) }

// Abandon is Flow.Abandon for a Forgejo sign-in.
func (f *Forgejo) Abandon(state string) ReturnTo { return f.flow.Abandon(state) }
