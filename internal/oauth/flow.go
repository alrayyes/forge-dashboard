package oauth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"sync"
	"time"

	"golang.org/x/oauth2"
)

// ErrInvalidState is what Complete answers for a callback whose state we never
// issued, already used, or let expire. The handler turns it into a 400 and
// stores nothing.
var ErrInvalidState = errors.New("oauth: unknown, used or expired state")

// ErrExchange is what Complete answers when the forge refused the code, or the
// verifier didn't match the challenge, or the token endpoint couldn't be
// reached. Nothing was stored.
var ErrExchange = errors.New("oauth: code exchange failed")

// ErrUnreachable is wrapped beside ErrExchange or ErrAccount when the forge
// didn't answer at all, or answered with a server error: trying again may work.
var ErrUnreachable = errors.New("oauth: the forge didn't answer")

// MaxPendingLogins caps the sign-in attempts held in memory at once. Beginning
// one needs no session, so without a cap anyone could grow the map.
const MaxPendingLogins = 100

// MaxPendingLoginsPerClient bounds how many of those one client address holds,
// so it can't take every place and leave none for the owner. Past it a client's
// new attempt replaces its own oldest one, never anyone else's.
const MaxPendingLoginsPerClient = 20

// ErrTooManyPending is what BeginLogin answers while MaxPendingLogins attempts
// are waiting. The handler turns it into a 429.
var ErrTooManyPending = errors.New("oauth: too many sign-in attempts pending")

type attempt struct {
	cfg      oauth2.Config
	instance string
	verifier string
	returnTo ReturnTo
	expires  time.Time

	// login marks an attempt to sign in to the dashboard, as opposed to one that
	// connects an account. Each kind completes only through its own method, so
	// a connect callback can never be fed a login state or the other way round.
	login bool
	// held marks a connect attempt made on a board with no owner.
	held bool
	// client is the address key a login was begun from.
	client string
	// next is the page a finished login sends the browser to, already checked
	// by the handler that took it.
	next string
	// browser is the hash of the secret held by the browser that began a login.
	browser [sha256.Size]byte
}

// Flow runs the authorization code grant with PKCE (S256) against one forge.
// Each Begin issues a fresh state and code verifier, held in memory until the
// callback uses them once or the ttl runs out. A restart drops pending
// attempts, which only costs the user a second click.
type Flow struct {
	cfg oauth2.Config
	ttl time.Duration
	now func() time.Time

	mu      sync.Mutex
	pending map[string]attempt
	epoch   uint64 // how many times DropAll has run.
}

// NewFlow builds a Flow for cfg. now is injected so expiry is testable.
func NewFlow(cfg oauth2.Config, ttl time.Duration, now func() time.Time) *Flow {
	return &Flow{cfg: cfg, ttl: ttl, now: now, pending: map[string]attempt{}}
}

// Begin starts an attempt and returns the forge URL to send the browser to.
// to is the page the sign-in goes back to.
func (f *Flow) Begin(to ReturnTo) string {
	return f.BeginWith(f.base().Endpoint, "", to)
}

// base is the configuration a Begin starts from.
func (f *Flow) base() oauth2.Config {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.cfg
}

// BeginWith is Begin against a forge whose endpoints are known only now, such
// as a self-hosted instance the owner names. instance rides along with the
// attempt and comes back from CompleteWith, so the callback knows which
// instance the state was issued for without trusting anything in the request.
func (f *Flow) BeginWith(endpoint oauth2.Endpoint, instance string, to ReturnTo) string {
	state := rand.Text()
	verifier := oauth2.GenerateVerifier()

	// The client is read and the attempt stored under one lock, so a
	// reconfigure lands wholly before or after: no attempt made with the old
	// client outlives it.
	f.mu.Lock()
	defer f.mu.Unlock()

	cfg := f.cfg
	cfg.Endpoint = endpoint

	f.dropExpired()
	f.pending[state] = attempt{cfg: cfg, instance: instance, verifier: verifier, returnTo: to, expires: f.now().Add(f.ttl)}

	return cfg.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier))
}

// Complete checks state, then exchanges code for a token using the verifier
// that went with that state. The state is consumed either way, so a replayed
// callback fails. An unknown or expired state never reaches the token endpoint.
func (f *Flow) Complete(ctx context.Context, state, code string) (*oauth2.Token, error) {
	token, _, err := f.CompleteWith(ctx, state, code)

	return token, err
}

// CompleteWith is Complete for an attempt started with BeginWith. It also
// returns the instance that attempt named.
func (f *Flow) CompleteWith(ctx context.Context, state, code string) (*oauth2.Token, string, error) {
	token, instance, _, _, err := f.complete(ctx, state, code, false)

	return token, instance, err
}

// complete is CompleteWith that also returns the client id the attempt used
// when it was a public one (no secret), and "" otherwise, and the scopes it
// asked for.
func (f *Flow) complete(ctx context.Context, state, code string, held bool) (*oauth2.Token, string, string, []string, error) {
	a, ok := f.take(state)
	if !ok || a.login || a.held != held {
		return nil, "", "", nil, ErrInvalidState
	}

	token, err := a.cfg.Exchange(withClient(ctx), code, oauth2.VerifierOption(a.verifier))
	if err != nil {
		return nil, "", "", nil, fmt.Errorf("%w: %s", ErrExchange, redact(err))
	}

	return token, a.instance, publicClientID(a.cfg), a.cfg.Scopes, nil
}

// publicClientID is cfg's client id when it has no secret, and "" otherwise.
func publicClientID(cfg oauth2.Config) string {
	if cfg.ClientSecret != "" {
		return ""
	}

	return cfg.ClientID
}

// BeginAs is BeginWith for a client the owner named for this attempt only. It
// has no secret and asks for scopes; the attempt remembers the client id.
func (f *Flow) BeginAs(endpoint oauth2.Endpoint, instance, clientID string, scopes []string, to ReturnTo) string {
	state := rand.Text()
	verifier := oauth2.GenerateVerifier()

	f.mu.Lock()
	defer f.mu.Unlock()

	cfg := f.cfg
	cfg.Endpoint, cfg.ClientID, cfg.ClientSecret, cfg.Scopes = endpoint, clientID, "", scopes

	f.dropExpired()
	f.pending[state] = attempt{cfg: cfg, instance: instance, verifier: verifier, returnTo: to, expires: f.now().Add(f.ttl)}

	return cfg.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier))
}

// beginHeld is BeginWith for the browser that holds setup. There is one such
// browser, so there is one such attempt. adjust names the client it uses.
func (f *Flow) beginHeld(instance string, to ReturnTo, adjust func(*oauth2.Config)) (string, string) {
	state := rand.Text()
	verifier := oauth2.GenerateVerifier()

	f.mu.Lock()
	defer f.mu.Unlock()

	cfg := f.cfg
	adjust(&cfg)

	f.dropExpired()
	maps.DeleteFunc(f.pending, func(_ string, a attempt) bool { return a.held })
	f.pending[state] = attempt{cfg: cfg, instance: instance, verifier: verifier, returnTo: to, expires: f.now().Add(f.ttl), held: true}

	return cfg.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier)), state
}

// BeginLogin starts an attempt to sign in to the dashboard with the forge's
// account. It returns the forge URL and a secret for the browser to hold in a
// cookie: only that browser can finish the attempt, which stops a login being
// planted in someone else's session. The attempt keeps a hash of the secret.
// client is the address key of the caller, which MaxPendingLoginsPerClient
// counts by. next is where a finished login sends the browser.
func (f *Flow) BeginLogin(endpoint oauth2.Endpoint, instance, client, next string) (string, string, error) {
	return f.beginLogin(instance, client, next, func(c *oauth2.Config) { c.Endpoint = endpoint })
}

// BeginLoginAs is BeginLogin for a public client the owner named: no secret,
// and the given scopes. The client is the one the account was linked with.
func (f *Flow) BeginLoginAs(endpoint oauth2.Endpoint, instance, clientID string, scopes []string, client, next string) (string, string, error) {
	return f.beginLogin(instance, client, next, func(c *oauth2.Config) {
		c.Endpoint, c.ClientID, c.ClientSecret, c.Scopes = endpoint, clientID, "", scopes
	})
}

func (f *Flow) beginLogin(instance, client, next string, adjust func(*oauth2.Config)) (string, string, error) {
	state := rand.Text()
	browser := rand.Text()
	verifier := oauth2.GenerateVerifier()

	f.mu.Lock()
	defer f.mu.Unlock()

	f.dropExpired()

	if f.makeRoomForLogin(client) >= MaxPendingLogins {
		return "", "", ErrTooManyPending
	}

	cfg := f.cfg
	adjust(&cfg)

	f.pending[state] = attempt{
		cfg: cfg, instance: instance, verifier: verifier, expires: f.now().Add(f.ttl),
		login: true, client: client, next: next, browser: sha256.Sum256([]byte(browser)),
	}

	return cfg.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier)), browser, nil
}

// makeRoomForLogin drops client's oldest login when it holds as many as it may,
// and returns how many logins are then waiting. Callers hold f.mu.
func (f *Flow) makeRoomForLogin(client string) int {
	logins, held := 0, 0
	oldest := ""

	for state, a := range f.pending {
		if !a.login {
			continue
		}

		logins++

		if a.client != client {
			continue
		}

		held++

		if oldest == "" || a.expires.Before(f.pending[oldest].expires) {
			oldest = state
		}
	}

	if held >= MaxPendingLoginsPerClient {
		delete(f.pending, oldest)
		logins--
	}

	return logins
}

// LoginResult is what a finished login attempt carries back: the instance it
// was begun for (empty on GitHub), where to send the browser, and the public
// client the attempt used, "" when it used the server's own.
type LoginResult struct {
	Instance string
	Next     string
	ClientID string
	// Scopes is what the attempt asked for.
	Scopes []string
}

// CompleteLogin is Complete for an attempt started with BeginLogin. browser is
// the secret BeginLogin returned, read back from the caller's cookie. A state
// from a connect attempt, or one with the wrong secret, is ErrInvalidState and
// never reaches the token endpoint. The state is spent either way.
func (f *Flow) CompleteLogin(ctx context.Context, state, browser, code string) (*oauth2.Token, LoginResult, error) {
	a, ok := f.take(state)
	if !ok || !a.login {
		return nil, LoginResult{}, ErrInvalidState
	}

	if !a.beganIn(browser) {
		return nil, LoginResult{}, ErrInvalidState
	}

	token, err := a.cfg.Exchange(withClient(ctx), code, oauth2.VerifierOption(a.verifier))
	if err != nil {
		return nil, LoginResult{}, exchangeFailure(err)
	}

	return token, LoginResult{Instance: a.instance, Next: a.next, ClientID: publicClientID(a.cfg), Scopes: a.cfg.Scopes}, nil
}

// beganIn says whether browser is the secret held by the browser that began this
// login.
func (a attempt) beganIn(browser string) bool {
	got := sha256.Sum256([]byte(browser))

	return browser != "" && subtle.ConstantTimeCompare(got[:], a.browser[:]) == 1
}

// exchangeFailure is ErrExchange, wrapping ErrUnreachable too when the code
// never got an answer: a transport error or a server error, as opposed to the
// forge refusing it.
func exchangeFailure(err error) error {
	var (
		transport *url.Error
		refused   *oauth2.RetrieveError
	)

	if errors.As(err, &transport) ||
		(errors.As(err, &refused) && refused.Response != nil && refused.Response.StatusCode >= http.StatusInternalServerError) {
		return fmt.Errorf("%w: %w: %s", ErrExchange, ErrUnreachable, redact(err))
	}

	return fmt.Errorf("%w: %s", ErrExchange, redact(err))
}

// Reconfigure changes the client and drops every pending attempt in one step:
// an attempt begun with the old client can't be completed, and none begins with
// it afterwards. It counts as a disconnect for Epoch.
func (f *Flow) Reconfigure(clientID, clientSecret string) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.cfg.ClientID, f.cfg.ClientSecret = clientID, clientSecret
	f.epoch++
	f.pending = map[string]attempt{}
}

// DropAll forgets every pending attempt, so none started before now can be
// completed, and moves the epoch on for one already past its state check.
func (f *Flow) DropAll() {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.epoch++
	f.pending = map[string]attempt{}
}

// Epoch changes on every DropAll. A caller that reads it before a slow step and
// finds it changed at the save must store nothing.
func (f *Flow) Epoch() uint64 {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.epoch
}

// take removes and returns the unexpired attempt issued for state.
func (f *Flow) take(state string) (attempt, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	key, found, ok := f.find(state)
	if ok {
		delete(f.pending, key)
	}

	return found, ok
}

// dropExpired keeps abandoned attempts from piling up. Callers hold f.mu.
func (f *Flow) dropExpired() {
	now := f.now()
	for state, a := range f.pending {
		if !now.Before(a.expires) {
			delete(f.pending, state)
		}
	}
}
