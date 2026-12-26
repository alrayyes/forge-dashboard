package oauth

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/logmask"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"golang.org/x/oauth2"
)

// forgejoForge is the key of Forgejo's row in the token store.
const forgejoForge = "forgejo"

const (
	// attemptTTL is how long a started sign-in stays valid. Long enough to
	// log in to the forge and approve, short enough that an abandoned one is
	// useless.
	attemptTTL = 10 * time.Minute

	// AttemptTTL is attemptTTL for callers that must expire alongside an attempt,
	// such as the cookie that binds a sign-in to its browser.
	AttemptTTL = attemptTTL

	accountTimeout = 15 * time.Second
	maxAccountBody = 1 << 20
)

// ErrAccount means the instance granted a token but would not say whose it is.
var ErrAccount = errors.New("oauth: could not read the account name")

var errDisconnected = errors.New("oauth: the account was disconnected")

// TokenStore is where the token pair lives. settings.Store implements it.
type TokenStore interface {
	// SaveOAuthToken stores a refreshed pair and keeps the account id on file.
	SaveOAuthToken(ctx context.Context, forge, instance string, token *oauth2.Token) error
	// SaveOAuthAccount stores the pair of a new link with its account's id and
	// picture address.
	SaveOAuthAccount(ctx context.Context, forge, instance string, accountID int64, avatarURL string, token *oauth2.Token) error
	// LinkedAccount is the instance a link is for and its account id, 0 if
	// none was recorded.
	LinkedAccount(ctx context.Context, forge string) (instance string, accountID int64, err error)
	// LinkedAvatar is the linked account's picture address, "" if none was
	// recorded.
	LinkedAvatar(ctx context.Context, forge string) (string, error)
	// RecordOAuthAccount adds what a link lacks of the two.
	RecordOAuthAccount(ctx context.Context, forge, instance string, accountID int64, avatarURL string) error
	OAuthToken(ctx context.Context, forge string) (instance string, token *oauth2.Token, err error)
	DeleteOAuthToken(ctx context.Context, forge string) error
	// MarkOAuthNeedsSignIn records that the forge rejected the refresh token.
	MarkOAuthNeedsSignIn(ctx context.Context, forge string) error
}

// ClientStore holds the client id of a public client the owner registered on
// their own Forgejo, since a refresh has to name it. A sign-in's SaveLink writes
// it. settings.Store implements it.
type ClientStore interface {
	OAuthClientID(ctx context.Context, forge string) (string, error)
	DeleteOAuthClientID(ctx context.Context, forge string) error
	// ForgejoWantsNotifications says whether a sign-in with clientID on
	// instance asks for the notification scope.
	ForgejoWantsNotifications(ctx context.Context, instance, clientID string) (bool, error)
	// SaveForgejoNotificationGrant records whether a sign-in asked for it.
	SaveForgejoNotificationGrant(ctx context.Context, instance, clientID string, granted bool) error
	// RefuseForgejoScopes records that the forge refused what a sign-in asked
	// for because its grant holds other scopes.
	RefuseForgejoScopes(ctx context.Context, instance, clientID string, askedNotifications bool) error
}

// Link is a finished sign-in, ready to be stored.
type Link struct {
	Instance string
	Account  string
	// AccountID is the immutable id of the account on the instance.
	AccountID int64
	// AvatarURL is where the account's picture is.
	AvatarURL string
	// ClientID is the public client the sign-in used.
	ClientID string
	// Notifications is true when the sign-in asked for read:notification.
	Notifications bool
	Token         *oauth2.Token
}

// SaveLink stores a finished sign-in over any earlier link, all of it or none
// of it. It runs under the connection's lock, so it must not call back into the
// connection.
type SaveLink func(ctx context.Context, link Link) error

// ForgejoScopes are what the dashboard asks Forgejo for. A grant with no API
// scope is given all of them, so they are requested explicitly.
func ForgejoScopes() []string {
	return []string{"write:repository", "write:issue", "read:user"}
}

// ForgejoNotificationScope reads the account's notifications. A link has it only
// once its owner turned that on: Forgejo refuses a sign-in asking for other
// scopes than the grant it holds, so it can't be added to every link.
const ForgejoNotificationScope = "read:notification"

// scopes is what a sign-in with clientID on instance asks for, in the order the
// grant has them. turnOn adds the notification scope to a link that lacks it.
func (f *Forgejo) scopes(ctx context.Context, instance, clientID string, turnOn bool) ([]string, error) {
	want := turnOn

	if !want && f.clients != nil {
		var err error
		if want, err = f.clients.ForgejoWantsNotifications(ctx, instance, clientID); err != nil {
			return nil, fmt.Errorf("oauth: read the scopes to ask for: %w", err)
		}
	}

	if want {
		return append(ForgejoScopes(), ForgejoNotificationScope), nil
	}

	return ForgejoScopes(), nil
}

// ScopesFor is what a sign-in with clientID on instance would ask for now.
func (f *Forgejo) ScopesFor(ctx context.Context, instance, clientID string) ([]string, error) {
	if f == nil {
		return ForgejoScopes(), nil
	}

	return f.scopes(ctx, strings.TrimSuffix(instance, "/"), clientID, false)
}

// Forgejo links one owner's Forgejo account with OAuth (#3951). It starts and
// finishes the sign-in, keeps the token pair in the store, and hands the
// Forgejo client a bearer token that refreshes itself. One Forgejo per
// process shares one refresh state, so a rebuilt client never spends a refresh
// token another already used.
type Forgejo struct {
	ctx   context.Context //nolint:containedctx // the process's context, for refresh calls that outlive a request.
	cfg   oauth2.Config
	flow  *Flow
	store TokenStore
	// clients holds the public client's id.
	clients ClientStore
	// renewals is set once, before use. Nil records nothing.
	renewals RenewalRecorder

	// mu guards the fields below, and every write to the store, so a refresh
	// that was already running can't save its pair after Disconnect deleted it.
	mu  sync.Mutex
	gen int
	// signInPairs counts the pairs a sign-in put under the link (#7159), by
	// renewing it or by replacing it (#7234). A saver or a bearer made before one
	// belongs to a retired pair.
	signInPairs int
	source      *Source
	saver       *guardedSaver // the source's saver, which knows when a refresh was saved.
	instance    string
	// signIns has a channel for each sign-in that may have retired the pair and
	// not stored its own yet. It is closed when the sign-in ends.
	signIns map[chan struct{}]struct{}

	fill fillGate
	// now replaces the clock fill reads, for a test.
	now func() time.Time

	// onSignInWait is set by tests only, to know a renewal is waiting.
	onSignInWait func()
}

// NewForgejo builds the connection for the public OAuth clients owners
// register on their Forgejo with redirectURL as the redirect URI. ctx is the
// process's own context.
func NewForgejo(ctx context.Context, redirectURL string, store TokenStore) *Forgejo {
	cfg := oauth2.Config{RedirectURL: redirectURL}

	return &Forgejo{ctx: ctx, cfg: cfg, flow: NewFlow(cfg, attemptTTL, time.Now), store: store, now: time.Now}
}

// UseClientStore sets where the Client ID the owner names is kept, with no
// secret, for refreshes.
func (f *Forgejo) UseClientStore(c ClientStore) {
	f.clients = c
}

// BeginPublic starts a sign-in with a public client the owner registered on
// instance, and returns the consent page URL. There is no secret. turnOn asks
// for the notification scope too.
func (f *Forgejo) BeginPublic(ctx context.Context, instance, clientID string, to ReturnTo, turnOn bool) (string, error) {
	instance = strings.TrimSuffix(instance, "/")

	scopes, err := f.scopes(ctx, instance, clientID, turnOn)
	if err != nil {
		return "", err
	}

	return f.flow.BeginAs(endpoint(instance), instance, clientID, scopes, to), nil
}

// BeginHeld is BeginPublic for a board with no owner, started by the browser
// that holds setup. Only FinishHeld completes it, so no signed-in request can.
// It drops the one started before it.
func (f *Forgejo) BeginHeld(ctx context.Context, instance, clientID string, to ReturnTo) (authURL, state string, err error) {
	instance = strings.TrimSuffix(instance, "/")

	scopes, err := f.scopes(ctx, instance, clientID, false)
	if err != nil {
		return "", "", err
	}

	authURL, state = f.flow.beginHeld(instance, to, func(c *oauth2.Config) {
		c.Endpoint, c.ClientID, c.ClientSecret, c.Scopes = endpoint(instance), clientID, "", scopes
	})

	return authURL, state, nil
}

// Refused ends the pending attempt for state, whose scopes Forgejo refused
// because its grant holds others, and records that. A login is recorded only for
// the browser that began it, named by browser as for CompleteLogin; "" records
// no login. live is false when nothing was there to record.
func (f *Forgejo) Refused(ctx context.Context, state, browser string) (to ReturnTo, live bool) {
	a, ok := f.flow.take(state)
	if !ok || (a.login && !a.beganIn(browser)) {
		return to, false
	}

	if f.clients != nil {
		asked := slices.Contains(a.cfg.Scopes, ForgejoNotificationScope)
		if err := f.clients.RefuseForgejoScopes(ctx, a.instance, a.cfg.ClientID, asked); err != nil {
			slog.Warn("forgejo sign-in: could not record the refused scopes", "error", err)
		}
	}

	return a.returnTo, true
}

// endpoint is Forgejo's own OAuth routes on instance. Credentials go in the
// form body: an authorization code is single use, so a first attempt in the
// wrong style that the instance answers with a failure would burn it.
func endpoint(instance string) oauth2.Endpoint {
	return oauth2.Endpoint{
		AuthURL:   instance + "/login/oauth/authorize",
		TokenURL:  instance + "/login/oauth/access_token",
		AuthStyle: oauth2.AuthStyleInParams,
	}
}

// FinishWith completes the sign-in the browser returns from. It checks the state
// and PKCE verifier, exchanges the code, reads the account name, and only then
// hands the link to save. It returns the instance the attempt named and the
// account's login. On any error an earlier link is still the one in use.
func (f *Forgejo) FinishWith(ctx context.Context, state, code string, save SaveLink) (instance, account string, err error) {
	return f.finish(ctx, state, code, false, save)
}

// FinishHeld is FinishWith for an attempt started with BeginHeld.
func (f *Forgejo) FinishHeld(ctx context.Context, state, code string, save SaveLink) (instance, account string, err error) {
	return f.finish(ctx, state, code, true, save)
}

func (f *Forgejo) finish(ctx context.Context, state, code string, held bool, save SaveLink) (instance, account string, err error) {
	// Read before the state is used up: a disconnect from here on wins.
	epoch := f.flow.Epoch()

	// From the exchange until the new pair is stored, the old one is refused.
	defer f.signInStarted()()

	token, instance, clientID, scopes, err := f.flow.complete(ctx, state, code, held)
	if err != nil {
		return "", "", err
	}

	who, err := readAccount(ctx, instance, token.AccessToken)
	if err != nil {
		return "", "", err
	}

	account = who.Login

	f.mu.Lock()
	defer f.mu.Unlock()

	if f.flow.Epoch() != epoch {
		return "", "", fmt.Errorf("%w: disconnected during the sign-in", ErrInvalidState)
	}

	if err := save(ctx, Link{Instance: instance, Account: account, AccountID: who.ID, AvatarURL: who.AvatarURL, ClientID: clientID, Notifications: slices.Contains(scopes, ForgejoNotificationScope), Token: token}); err != nil {
		return "", "", fmt.Errorf("oauth: store link: %w", err)
	}

	// Only now is an earlier link gone. After a failed save a refresh of its
	// pair, already under way, still has to be stored: it has spent the old one.
	f.gen++
	f.signInPairs++
	f.source = nil

	return instance, account, nil
}

// storedClientID is the public client id on file, empty when there is none.
func (f *Forgejo) storedClientID(ctx context.Context) (string, error) {
	if f.clients == nil {
		return "", nil
	}

	id, err := f.clients.OAuthClientID(ctx, forgejoForge)
	if err != nil {
		return "", fmt.Errorf("oauth: read client id: %w", err)
	}

	return id, nil
}

// LinkedClientID is the public client id of the account linked on instance. It
// is empty when nothing is linked or the link is on another address.
func (f *Forgejo) LinkedClientID(ctx context.Context, instance string) (string, error) {
	if f == nil {
		return "", nil
	}

	f.mu.Lock()
	defer f.mu.Unlock()

	linkedTo, _, err := f.store.OAuthToken(ctx, forgejoForge)
	if errors.Is(err, settings.ErrNotFound) {
		return "", nil
	}

	if err != nil {
		return "", fmt.Errorf("oauth: read stored token: %w", err)
	}

	if strings.TrimSuffix(linkedTo, "/") != strings.TrimSuffix(instance, "/") {
		return "", nil
	}

	return f.storedClientID(ctx)
}

// Disconnect deletes the token pair and client id, as DisconnectWith.
func (f *Forgejo) Disconnect(ctx context.Context) error {
	return f.DisconnectWith(ctx, f.deleteLink)
}

// DisconnectWith ends the link: it drops every pending sign-in and calls remove
// to delete what is stored. A sign-in or a refresh already under way can no
// longer save its result. remove runs under the connection's lock, so it must
// not call back into the connection.
func (f *Forgejo) DisconnectWith(ctx context.Context, remove func(context.Context) error) error {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.flow.DropAll()
	f.gen++
	f.source = nil

	return remove(ctx)
}

func (f *Forgejo) deleteLink(ctx context.Context) error {
	if err := f.store.DeleteOAuthToken(ctx, forgejoForge); err != nil {
		return fmt.Errorf("oauth: delete token: %w", err)
	}

	if f.clients != nil {
		if err := f.clients.DeleteOAuthClientID(ctx, forgejoForge); err != nil {
			return fmt.Errorf("oauth: delete client id: %w", err)
		}
	}

	return nil
}

// Bearer returns a function that yields a current access token for instance,
// refreshing it when it has expired, and whether an account is linked at all.
func (f *Forgejo) Bearer(ctx context.Context, instance string) (func() (string, error), bool) {
	if f == nil {
		return nil, false
	}

	instance = strings.TrimSuffix(instance, "/")

	f.mu.Lock()
	defer f.mu.Unlock()

	if f.source == nil || f.instance != instance {
		linkedTo, stored, err := f.store.OAuthToken(ctx, forgejoForge)
		if errors.Is(err, settings.ErrNotFound) {
			return nil, false
		}

		if err != nil {
			// A read that failed is not "not linked": say so on every request
			// rather than quietly fall back to another credential.
			return func() (string, error) { return "", fmt.Errorf("oauth: read stored token: %w", err) }, true
		}

		// The pair belongs to the host that granted it. Asked for any other
		// address, say it isn't linked: nothing of it is sent there, not the
		// access token and not, on a refresh, the client secret.
		if strings.TrimSuffix(linkedTo, "/") != instance {
			// Only a source for an address the link has left is stale. A client
			// still asking for that address must not drop the current one, or a
			// second source would spend the same refresh token.
			if f.instance != strings.TrimSuffix(linkedTo, "/") {
				f.source, f.instance = nil, ""
			}

			return nil, false
		}

		cfg := f.refreshConfig(ctx, instance)
		saver := &guardedSaver{f: f, gen: f.gen, signInPairs: f.signInPairs, instance: instance}
		f.saver = saver
		f.source = NewSource(f.ctx, cfg, stored, saver)
		f.instance = instance
	}

	return f.bearerFrom(f.source, f.saver, f.signInPairs, instance), true
}

// bearerFrom is the bearer Bearer hands out. A client holds it for as long as
// it lives, so after a sign-in replaced the pair (more than seen of them) it
// moves to the new one by itself.
func (f *Forgejo) bearerFrom(source *Source, saver *guardedSaver, seen int, instance string) func() (string, error) {
	return func() (string, error) {
		if newer, ok := f.renewedSince(seen, instance); ok {
			return newer()
		}

		tok, err := source.Token()
		if err != nil {
			// The sign-in may have landed while this was refreshing.
			if newer, ok := f.renewedSince(seen, instance); ok {
				return newer()
			}

			return "", bearerError(err)
		}

		saver.backfill(tok.AccessToken)

		return tok.AccessToken, nil
	}
}

// renewedSince is a bearer for instance when a sign-in has replaced the pair
// since there had been seen of those.
func (f *Forgejo) renewedSince(seen int, instance string) (func() (string, error), bool) {
	f.mu.Lock()
	renewed := f.signInPairs != seen
	f.mu.Unlock()

	if !renewed {
		return nil, false
	}

	return f.Bearer(f.ctx, instance)
}

// signInStarted notes a sign-in that is about to exchange its code, and
// returns what ends it.
func (f *Forgejo) signInStarted() (ended func()) {
	done := make(chan struct{})

	f.mu.Lock()
	defer f.mu.Unlock()

	if f.signIns == nil {
		f.signIns = map[chan struct{}]struct{}{}
	}

	f.signIns[done] = struct{}{}

	return func() {
		f.mu.Lock()
		defer f.mu.Unlock()

		delete(f.signIns, done)
		close(done)
	}
}

// FillAccount reads, in the background, what a link made before it was recorded
// lacks. The caller never waits for the forge, and calls within fillRetry of
// the last attempt do nothing. It is safe on a nil *Forgejo.
func (f *Forgejo) FillAccount() {
	if f == nil || !f.fill.enter(f.now()) {
		return
	}

	go func() {
		defer f.fill.leave()

		instance, _, err := f.store.LinkedAccount(f.ctx, forgejoForge)
		if err != nil {
			return
		}

		instance = strings.TrimSuffix(instance, "/")

		bearer, linked := f.Bearer(f.ctx, instance)
		if !linked {
			return
		}

		f.mu.Lock()
		guard := &guardedSaver{f: f, gen: f.gen, signInPairs: f.signInPairs, instance: instance}
		f.mu.Unlock()

		token, err := bearer()
		if err != nil {
			slog.Warn("oauth: could not record the linked account", "forge", forgejoForge, "error", logmask.Text(err.Error()))

			return
		}

		backfillAccount(f.ctx, f.store, forgejoForge, instance,
			func(ctx context.Context) (Account, error) { return readAccount(ctx, instance, token) },
			guard.stillCurrent)
	}()
}

// guardedSaver saves a refreshed pair only while the connection it was made
// for is still the current one.
type guardedSaver struct {
	f           *Forgejo
	gen         int
	signInPairs int
	instance    string
	// refreshed is set when a refresh was saved and its account id not yet checked.
	refreshed atomic.Bool
}

func (g *guardedSaver) Save(ctx context.Context, token *oauth2.Token) error {
	g.f.mu.Lock()
	defer g.f.mu.Unlock()

	if g.replaced() {
		return errDisconnected
	}

	if err := g.f.store.SaveOAuthToken(ctx, forgejoForge, g.instance, token); err != nil {
		return fmt.Errorf("oauth: save token: %w", err)
	}

	// The caller fills in a missing account id once it has let go of the
	// source's lock: the read is a network call.
	g.refreshed.Store(true)

	return nil
}

// backfill gives a link what it lacks of its account after a refresh was saved,
// reading it with the token just handed out. It never fails the caller.
func (g *guardedSaver) backfill(accessToken string) {
	if !g.refreshed.CompareAndSwap(true, false) {
		return
	}

	backfillAccount(g.f.ctx, g.f.store, forgejoForge, g.instance,
		func(ctx context.Context) (Account, error) { return readAccount(ctx, g.instance, accessToken) },
		g.stillCurrent)
}

// stillCurrent reports whether the connection this saver was made for is
// still the current one.
func (g *guardedSaver) stillCurrent() bool {
	g.f.mu.Lock()
	defer g.f.mu.Unlock()

	return !g.replaced()
}

// replaced reports whether the pair this saver was made for is no longer the
// link's. Callers hold f.mu.
func (g *guardedSaver) replaced() bool {
	return g.f.gen != g.gen || g.f.signInPairs != g.signInPairs
}

// superseded reports whether a sign-in put a newer pair under the link this
// saver was made for, which its bearers move to by themselves.
func (g *guardedSaver) superseded() bool {
	g.f.mu.Lock()
	defer g.f.mu.Unlock()

	return g.f.signInPairs != g.signInPairs
}

// settle waits for the sign-ins under way now, any of which may be why a
// refresh was refused (#7226). Ones that start later are not waited for, so a
// stream of them can't hold a request. The caller holds its source's lock,
// which a sign-in never takes, and not f.mu.
func (g *guardedSaver) settle() {
	g.f.mu.Lock()
	under := slices.Collect(maps.Keys(g.f.signIns))
	g.f.mu.Unlock()

	if len(under) > 0 && g.f.onSignInWait != nil {
		g.f.onSignInWait()
	}

	for _, done := range under {
		select {
		case <-done:
		case <-g.f.ctx.Done():
			return
		}
	}
}

// Rejected records that the forge refused the refresh token, while the
// connection this was made for is still the current one.
func (g *guardedSaver) Rejected(ctx context.Context) error {
	g.f.mu.Lock()
	defer g.f.mu.Unlock()

	if g.replaced() {
		return errDisconnected
	}

	if err := g.f.store.MarkOAuthNeedsSignIn(ctx, forgejoForge); err != nil {
		return fmt.Errorf("oauth: mark token rejected: %w", err)
	}

	return nil
}

// readAccount asks instance whose token this is. The token goes in a header,
// never in the URL, and no error here carries it.
func readAccount(ctx context.Context, instance, accessToken string) (Account, error) {
	ctx, cancel := context.WithTimeout(ctx, accountTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, instance+"/api/v1/user", nil)
	if err != nil {
		return Account{}, fmt.Errorf("%w: build request", ErrAccount)
	}

	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/json")

	resp, err := clientFor(ctx).Do(req)
	if err != nil {
		return Account{}, fmt.Errorf("%w: %w: request failed", ErrAccount, ErrUnreachable)
	}

	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode >= http.StatusInternalServerError {
		return Account{}, fmt.Errorf("%w: %w: status %d", ErrAccount, ErrUnreachable, resp.StatusCode)
	}

	if resp.StatusCode != http.StatusOK {
		return Account{}, fmt.Errorf("%w: status %d", ErrAccount, resp.StatusCode)
	}

	var body struct {
		ID        int64  `json:"id"`
		Login     string `json:"login"`
		AvatarURL string `json:"avatar_url"`
	}
	if err := decode(ctx, dashboard.ForgeForgejo, "/api/v1/user", resp, maxAccountBody, &body); err != nil || body.Login == "" || body.ID == 0 {
		return Account{}, fmt.Errorf("%w: unexpected answer", ErrAccount)
	}

	return Account{ID: body.ID, Login: body.Login, AvatarURL: body.AvatarURL}, nil
}

// refreshConfig is the client config a refresh for instance runs under: the
// public client's own id, with no secret.
func (f *Forgejo) refreshConfig(ctx context.Context, instance string) oauth2.Config {
	cfg := f.cfg
	cfg.Endpoint = endpoint(instance)

	if f.clients != nil {
		id, err := f.clients.OAuthClientID(ctx, forgejoForge)

		switch {
		case err != nil:
			// A refresh with no client id will fail: say why.
			slog.Warn("oauth: could not read the stored client id, refreshing without one",
				"error", logmask.Text(err.Error()))
		case id != "":
			cfg.ClientID = id
		}
	}

	return cfg
}
