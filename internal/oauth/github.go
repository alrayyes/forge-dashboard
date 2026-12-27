package oauth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/logmask"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"golang.org/x/oauth2"
)

// githubForge is the key of GitHub's row in the token store.
const githubForge = "github"

// GitHubURLs are the two hosts GitHub's OAuth uses: web for the consent page
// and token endpoint, API for the account read. Only a test changes them.
type GitHubURLs struct {
	Web string
	API string
}

var realGitHub = GitHubURLs{Web: "https://github.com", API: "https://api.github.com"}

// GitHub links the owner's GitHub account with the dashboard's GitHub App,
// through its user-to-server OAuth flow (#3951). User tokens expire and the
// refresh token rotates on every use, so the pair is saved before it is used,
// and one source per process spends each refresh token once. The token is for
// the user's identity and what the user can see. Installation tokens stay the
// credential for reads where an installation exists.
type GitHub struct {
	ctx   context.Context //nolint:containedctx // the process's context, for refresh calls that outlive a request.
	cfg   oauth2.Config
	flow  *Flow
	store TokenStore
	urls  GitHubURLs
	// renewals is set once, before use. Nil records nothing.
	renewals RenewalRecorder

	// mu guards the fields below and every write to the store, so a refresh
	// that was already running can't save its pair after Disconnect.
	mu     sync.Mutex
	gen    int
	source *Source
	saver  *githubSaver // the source's saver, which knows when a refresh was saved.
	login  string       // the linked account's login, once known; cleared with the pair.

	now         func() time.Time // the clock, for how long a failed lookup is remembered.
	loginFailed loginFailure
	loginFlight *loginFlight
	account     func(context.Context) (string, error) // replaces Account, for a test.
	fill        fillGate
}

// NewGitHub builds the connection for the GitHub App's client id and secret,
// with redirectURL as its callback URL. A blank id or secret makes Configured
// false.
func NewGitHub(ctx context.Context, clientID, clientSecret, redirectURL string, store TokenStore) *GitHub {
	return NewGitHubAt(ctx, clientID, clientSecret, redirectURL, store, realGitHub)
}

// NewGitHubAt is NewGitHub against other hosts, for a test.
func NewGitHubAt(ctx context.Context, clientID, clientSecret, redirectURL string, store TokenStore, urls GitHubURLs) *GitHub {
	cfg := oauth2.Config{
		ClientID:     clientID,
		ClientSecret: clientSecret,
		RedirectURL:  redirectURL,
		Endpoint: oauth2.Endpoint{
			AuthURL:   urls.Web + "/login/oauth/authorize",
			TokenURL:  urls.Web + "/login/oauth/access_token",
			AuthStyle: oauth2.AuthStyleInParams,
		},
	}

	return &GitHub{ctx: ctx, cfg: cfg, flow: NewFlow(cfg, attemptTTL, time.Now), store: store, urls: urls}
}

// Configured reports whether this server has a GitHub App client to sign in
// with. It is safe on a nil *GitHub.
func (g *GitHub) Configured() bool {
	if g == nil {
		return false
	}

	g.mu.Lock()
	defer g.mu.Unlock()

	return g.cfg.ClientID != "" && g.cfg.ClientSecret != ""
}

// Reconfigure makes the connection act as another GitHub App client, with no
// restart. Sign-ins not finished are dropped: they were started with the old
// client and could only fail at GitHub. A linked account stays, and its token
// is renewed with the new secret from the next use; when the new client belongs
// to another App the pair is not valid for it, so the caller ends the link
// first (DisconnectWith). A blank id or secret leaves the connection off.
func (g *GitHub) Reconfigure(clientID, clientSecret string) {
	g.mu.Lock()
	defer g.mu.Unlock()

	g.cfg.ClientID, g.cfg.ClientSecret = clientID, clientSecret
	g.flow.Reconfigure(clientID, clientSecret)
	// The running source holds the old client's configuration.
	g.source = nil
}

// Begin starts a sign-in and returns the consent page URL. No scope is sent: a
// GitHub App's user token is limited by the App's own permissions.
func (g *GitHub) Begin(to ReturnTo) string {
	return g.flow.Begin(to)
}

// BeginHeld is Begin for a board with no owner, started by the browser that
// holds setup. Only FinishHeld completes it, so no signed-in request can, and it
// drops the one started before it. clientID and clientSecret name an App that
// isn't the board's yet; both blank uses the configured one.
func (g *GitHub) BeginHeld(clientID, clientSecret string, to ReturnTo) (authURL, state string) {
	return g.flow.beginHeld("", to, func(c *oauth2.Config) {
		if clientID != "" {
			c.ClientID, c.ClientSecret = clientID, clientSecret
		}
	})
}

// Finish completes the sign-in the browser returns from. It checks the state
// and PKCE verifier, exchanges the code, reads the account's login, and only
// then stores the pair over any earlier one. On any error an earlier link is
// still the one in use.
func (g *GitHub) Finish(ctx context.Context, state, code string) (login string, err error) {
	return g.finish(ctx, state, code, false, func(ctx context.Context, _ string, save func(context.Context) error) error {
		return save(ctx)
	})
}

// HeldKeep decides what becomes of a held sign-in by login. save stores the
// pair, and does nothing until called.
type HeldKeep func(ctx context.Context, login string, save func(context.Context) error) error

// FinishHeld is Finish for an attempt started with BeginHeld: keep does what
// has to be done around storing the pair.
func (g *GitHub) FinishHeld(ctx context.Context, state, code string, keep HeldKeep) (login string, err error) {
	return g.finish(ctx, state, code, true, keep)
}

func (g *GitHub) finish(ctx context.Context, state, code string, held bool, keep HeldKeep) (login string, err error) {
	// Read before the state is used up: a disconnect from here on wins.
	epoch := g.flow.Epoch()

	token, _, _, _, err := g.flow.complete(ctx, state, code, held)
	if err != nil {
		return "", err
	}

	who, err := g.readAccount(ctx, token.AccessToken)
	if err != nil {
		return "", err
	}

	save := func(ctx context.Context) error {
		g.mu.Lock()
		defer g.mu.Unlock()

		// A held sign-in has nobody to disconnect it, and keep itself moves the
		// epoch on by switching to the App it saves.
		if !held && g.flow.Epoch() != epoch {
			return fmt.Errorf("%w: disconnected during the sign-in", ErrInvalidState)
		}

		if err := g.store.SaveOAuthAccount(ctx, githubForge, g.urls.Web, who.ID, who.AvatarURL, token); err != nil {
			return fmt.Errorf("oauth: store token: %w", err)
		}

		// Only now is an earlier link gone. After a failed save a refresh of its
		// pair, already under way, still has to be stored: it has spent the old one.
		g.gen++
		g.source, g.login = nil, who.Login

		return nil
	}

	if err := keep(ctx, who.Login, save); err != nil {
		return "", err
	}

	return who.Login, nil
}

// ErrNotRevoked is what Disconnect returns when it deleted the local pair but
// GitHub did not confirm the revocation, so the grant may still be live there.
var ErrNotRevoked = errors.New("oauth: the forge did not revoke the grant")

// Disconnect asks GitHub to revoke the grant, then deletes the token pair, as
// DisconnectWith.
func (g *GitHub) Disconnect(ctx context.Context) error {
	return g.DisconnectWith(ctx, func(ctx context.Context) error {
		if err := g.store.DeleteOAuthToken(ctx, githubForge); err != nil {
			return fmt.Errorf("oauth: delete token: %w", err)
		}

		return nil
	})
}

// DisconnectWith ends the link: it drops every pending sign-in, asks GitHub to
// revoke the grant, then calls remove to delete what is stored. A sign-in or a
// refresh already under way can no longer save its result. If GitHub can't be
// reached or refuses, remove still runs, the reason is logged and the error
// wraps ErrNotRevoked. Nothing is retried. remove runs under the connection's
// lock, so it must not call back into the connection.
func (g *GitHub) DisconnectWith(ctx context.Context, remove func(context.Context) error) error {
	// Before the revocation, which is slow: from here on nothing started
	// earlier can be saved.
	g.flow.DropAll()
	revokeErr := g.revoke(ctx)
	// Logged here: when remove fails too, its error is the one returned.
	if revokeErr != nil {
		slog.Warn("github disconnect: revocation failed", "error", revokeErr)
	}

	g.mu.Lock()
	defer g.mu.Unlock()

	// Again, for whatever started during the revocation and has not saved yet.
	// What already saved is about to be removed.
	g.flow.DropAll()
	g.gen++
	g.source, g.login = nil, ""

	if err := remove(ctx); err != nil {
		return err
	}

	return revokeErr
}

// Epoch changes on every disconnect. Read it before asking GitHub about
// something that is about to be stored, and pass it to UnlessDisconnected.
func (g *GitHub) Epoch() uint64 { return g.flow.Epoch() }

// UnlessDisconnected runs save unless there has been a disconnect since the
// epoch was read, and then answers ErrNotConnected. save runs under the
// connection's lock, so a disconnect either removes what it stored or stops it,
// and it must not call back into the connection.
func (g *GitHub) UnlessDisconnected(since uint64, save func() error) error {
	g.mu.Lock()
	defer g.mu.Unlock()

	if g.flow.Epoch() != since {
		return ErrNotConnected
	}

	return save()
}

// revoke deletes the App's grant for the linked user (DELETE
// /applications/{client_id}/grant), which ends the access token and its
// refresh token. It is a no-op when nothing is linked. The error never carries
// a token or the client secret.
func (g *GitHub) revoke(ctx context.Context) error {
	clientID, clientSecret := g.client()

	bearer, linked := g.Bearer(ctx)
	if !linked {
		return nil
	}

	accessToken, err := bearer()
	if err != nil {
		return fmt.Errorf("%w: no usable token: %w", ErrNotRevoked, err)
	}

	ctx, cancel := context.WithTimeout(ctx, accountTimeout)
	defer cancel()

	payload, err := json.Marshal(map[string]string{"access_token": accessToken})
	if err != nil {
		return fmt.Errorf("%w: build request", ErrNotRevoked)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodDelete,
		g.urls.API+"/applications/"+url.PathEscape(clientID)+"/grant", bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("%w: build request", ErrNotRevoked)
	}

	req.SetBasicAuth(clientID, clientSecret)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("Content-Type", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %s", ErrNotRevoked, transportReason(err))
	}

	defer func() { _ = resp.Body.Close() }()

	// Anything but 204 counts as not revoked, 401 and 404 included. GitHub
	// answers those for a token it no longer knows, which this can't tell
	// from a refusal, so the owner is told to check by hand rather than be
	// told it worked.
	if resp.StatusCode != http.StatusNoContent {
		return fmt.Errorf("%w: status %d", ErrNotRevoked, resp.StatusCode)
	}

	return nil
}

// client is the client id and secret the connection acts as now.
func (g *GitHub) client() (id, secret string) {
	g.mu.Lock()
	defer g.mu.Unlock()

	return g.cfg.ClientID, g.cfg.ClientSecret
}

// Bearer returns a function that yields a current user access token,
// refreshing it when it has expired, and whether an account is linked at all.
// With no client configured it answers no and leaves the stored pair alone:
// there is nothing to renew it with (#8438).
func (g *GitHub) Bearer(ctx context.Context) (func() (string, error), bool) {
	if g == nil {
		return nil, false
	}

	g.mu.Lock()
	defer g.mu.Unlock()

	if g.cfg.ClientID == "" || g.cfg.ClientSecret == "" {
		return nil, false
	}

	if g.source == nil {
		grantedBy, stored, err := g.store.OAuthToken(ctx, githubForge)
		if errors.Is(err, settings.ErrNotFound) {
			return nil, false
		}

		if err != nil {
			return func() (string, error) { return "", fmt.Errorf("oauth: read stored token: %w", err) }, true
		}

		// The pair belongs to the host that granted it. Nothing of it goes
		// anywhere else, not the access token and not, on a refresh, the secret.
		if strings.TrimSuffix(grantedBy, "/") != g.urls.Web {
			return nil, false
		}

		g.saver = &githubSaver{g: g, gen: g.gen}
		g.source = NewSource(g.ctx, g.cfg, stored, g.saver)
	}

	source, saver, gen := g.source, g.saver, g.gen

	return func() (string, error) {
		// A token already in memory is not handed out once the account has
		// been disconnected or replaced.
		g.mu.Lock()
		current := g.gen == gen
		g.mu.Unlock()

		if !current {
			return "", errDisconnected
		}

		tok, err := source.Token()
		if err != nil {
			return "", bearerError(err)
		}

		saver.backfill(tok.AccessToken)

		return tok.AccessToken, nil
	}, true
}

// FillAccount reads, in the background, what a link made before it was recorded
// lacks. The caller never waits for GitHub, and calls within fillRetry of the
// last attempt do nothing. It is safe on a nil *GitHub.
func (g *GitHub) FillAccount() {
	if g == nil || !g.fill.enter(g.clock()) {
		return
	}

	go func() {
		defer g.fill.leave()

		g.mu.Lock()
		guard := &githubSaver{g: g, gen: g.gen}
		g.mu.Unlock()

		bearer, linked := g.Bearer(g.ctx)
		if !linked {
			return
		}

		token, err := bearer()
		if err != nil {
			slog.Warn("oauth: could not record the linked account", "forge", githubForge, "error", logmask.Text(err.Error()))

			return
		}

		backfillAccount(g.ctx, g.store, githubForge, g.urls.Web,
			func(ctx context.Context) (Account, error) { return g.readAccount(ctx, token) },
			guard.stillCurrent)
	}()
}

// githubSaver saves a refreshed pair only while the connection it was made for
// is still the current one.
type githubSaver struct {
	g   *GitHub
	gen int
	// refreshed is set when a refresh was saved and its account id not yet checked.
	refreshed atomic.Bool
}

func (s *githubSaver) Save(ctx context.Context, token *oauth2.Token) error {
	s.g.mu.Lock()
	defer s.g.mu.Unlock()

	if s.g.gen != s.gen {
		return errDisconnected
	}

	if err := s.g.store.SaveOAuthToken(ctx, githubForge, s.g.urls.Web, token); err != nil {
		return fmt.Errorf("oauth: save token: %w", err)
	}

	// The caller fills in a missing account id once it has let go of the
	// source's lock: the read is a network call.
	s.refreshed.Store(true)

	return nil
}

// backfill gives a link what it lacks of its account after a refresh was saved,
// reading it with the token just handed out. It never fails the caller.
func (s *githubSaver) backfill(accessToken string) {
	if !s.refreshed.CompareAndSwap(true, false) {
		return
	}

	backfillAccount(s.g.ctx, s.g.store, githubForge, s.g.urls.Web,
		func(ctx context.Context) (Account, error) { return s.g.readAccount(ctx, accessToken) },
		s.stillCurrent)
}

// stillCurrent reports whether the connection this saver was made for is
// still the current one.
func (s *githubSaver) stillCurrent() bool {
	s.g.mu.Lock()
	defer s.g.mu.Unlock()

	return s.g.gen == s.gen
}

// Rejected records that GitHub refused the refresh token, while the connection
// this was made for is still the current one.
func (s *githubSaver) Rejected(ctx context.Context) error {
	s.g.mu.Lock()
	defer s.g.mu.Unlock()

	if s.g.gen != s.gen {
		return errDisconnected
	}

	if err := s.g.store.MarkOAuthNeedsSignIn(ctx, githubForge); err != nil {
		return fmt.Errorf("oauth: mark token rejected: %w", err)
	}

	return nil
}

// readAccount asks GitHub whose token this is. The token goes in a header,
// never in the URL, and no error here carries it.
func (g *GitHub) readAccount(ctx context.Context, accessToken string) (Account, error) {
	ctx, cancel := context.WithTimeout(ctx, accountTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.urls.API+"/user", nil)
	if err != nil {
		return Account{}, fmt.Errorf("%w: build request", ErrAccount)
	}

	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := client.Do(req)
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
	if err := decode(ctx, dashboard.ForgeGitHub, "/user", resp, maxAccountBody, &body); err != nil || body.Login == "" || body.ID == 0 {
		return Account{}, fmt.Errorf("%w: unexpected answer", ErrAccount)
	}

	return Account{ID: body.ID, Login: body.Login, AvatarURL: body.AvatarURL}, nil
}
