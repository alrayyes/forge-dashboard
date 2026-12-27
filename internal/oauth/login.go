package oauth

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"golang.org/x/oauth2"
)

// ErrNotConfigured is what BeginLogin answers when the server has no client to
// sign in with for that forge.
var ErrNotConfigured = errors.New("oauth: no client configured for this forge")

// BeginLogin starts a sign-in to the dashboard with the linked GitHub account.
// It returns the consent page URL and the secret the browser keeps in a
// cookie. It is Flow.BeginLogin for GitHub: no scope is sent.
func (g *GitHub) BeginLogin(client, next string) (authorizeURL, browser string, err error) {
	if !g.Configured() {
		return "", "", ErrNotConfigured
	}

	return g.flow.BeginLogin(g.flow.base().Endpoint, "", client, next)
}

// BeginLogin starts a sign-in to the dashboard with the account linked on
// instance. It signs in with the link's own client, so the forge sees the
// application the owner already approved.
func (f *Forgejo) BeginLogin(ctx context.Context, instance, client, next string) (authorizeURL, browser string, err error) {
	if f == nil {
		return "", "", ErrNotConfigured
	}

	instance = strings.TrimSuffix(instance, "/")

	clientID, err := f.LinkedClientID(ctx, instance)
	if err != nil {
		return "", "", err
	}

	if clientID == "" {
		return "", "", ErrNotConfigured
	}

	scopes, err := f.scopes(ctx, instance, clientID, false)
	if err != nil {
		return "", "", err
	}

	return f.flow.BeginLoginAs(endpoint(instance), instance, clientID, scopes, client, next)
}

// LoginIdentity is who a forge says completed a sign-in, and where to go next.
type LoginIdentity struct {
	// Instance is the Forgejo address the attempt named, empty on GitHub.
	Instance string
	// AccountID is the forge's immutable numeric account id.
	AccountID int64
	// Next is the page chosen when the sign-in began, "" when none was.
	Next string
}

// IsLogin says whether state is a pending sign-in to the dashboard, as opposed
// to a connection. It leaves the attempt pending.
func (f *Flow) IsLogin(state string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()

	_, a, ok := f.find(state)

	return ok && a.login
}

// CheckIssuer says whether iss, the `iss` parameter on a callback (RFC 9207),
// agrees with the authorization server the pending attempt for state was begun
// with, and leaves the attempt pending. A callback with no `iss` passes: Forgejo
// sends none, so only a value that is there can be wrong. An attempt that names
// no instance, which is every GitHub attempt, passes too: GitHub sends the fixed
// https://github.com/login/oauth, which has no instance to be compared to
// (docs/design/accounts.md). An unknown state passes: the exchange refuses
// it.
func (f *Flow) CheckIssuer(state, iss string) bool {
	if iss == "" {
		return true
	}

	f.mu.Lock()
	defer f.mu.Unlock()

	_, a, ok := f.find(state)
	if !ok || a.instance == "" {
		return true
	}

	return strings.TrimSuffix(iss, "/") == strings.TrimSuffix(a.instance, "/")
}

// CheckIssuer is Flow.CheckIssuer for a GitHub attempt.
func (g *GitHub) CheckIssuer(state, iss string) bool { return g.flow.CheckIssuer(state, iss) }

// CheckIssuer is Flow.CheckIssuer for a Forgejo attempt.
func (f *Forgejo) CheckIssuer(state, iss string) bool { return f.flow.CheckIssuer(state, iss) }

// IsLogin is Flow.IsLogin for a GitHub attempt.
func (g *GitHub) IsLogin(state string) bool { return g.flow.IsLogin(state) }

// IsLogin is Flow.IsLogin for a Forgejo attempt.
func (f *Forgejo) IsLogin(state string) bool { return f.flow.IsLogin(state) }

// FinishLogin completes a GitHub sign-in: it checks the state and that browser
// is the one that began it, exchanges the code and reads whose account it is.
// The token is used once and dropped: nothing is saved and nothing is revoked,
// so a sign-in never touches the connection.
func (g *GitHub) FinishLogin(ctx context.Context, state, browser, code string) (LoginIdentity, error) {
	token, res, err := g.flow.CompleteLogin(ctx, state, browser, code)
	if err != nil {
		return LoginIdentity{}, err
	}

	who, err := g.readAccount(ctx, token.AccessToken)
	if err != nil {
		return LoginIdentity{}, err
	}

	return LoginIdentity{AccountID: who.ID, Next: res.Next}, nil
}

// FinishLogin is GitHub.FinishLogin for the Forgejo instance the attempt named,
// with one difference: Forgejo retires the earlier refresh token at every code
// exchange, so when the account is the linked one its new pair becomes the
// link's (#7159). Any other account leaves the link as it was.
func (f *Forgejo) FinishLogin(ctx context.Context, state, browser, code string) (LoginIdentity, error) {
	// Read before the exchange: a connect or a disconnect from here on wins.
	f.mu.Lock()
	since := f.gen
	f.mu.Unlock()

	// From the exchange until the new pair is stored, the old one is refused.
	defer f.signInStarted()()

	token, res, err := f.flow.CompleteLogin(ctx, state, browser, code)
	if err != nil {
		return LoginIdentity{}, err
	}

	// The old pair is already retired, so a browser that goes away now must not
	// stop the new one being kept.
	ctx = context.WithoutCancel(ctx)

	who, err := readAccount(ctx, res.Instance, token.AccessToken)
	if err != nil {
		return LoginIdentity{}, err
	}

	f.renewLink(ctx, since, res, who.ID, token)

	return LoginIdentity{Instance: res.Instance, AccountID: who.ID, Next: res.Next}, nil
}

// renewLink stores token as the link's pair when the link is for the same
// account on the same instance, through the same client. It creates no link and
// never fails the sign-in: a pair it could not store leaves the old one, which
// the next refresh marks as needing a new sign-in.
func (f *Forgejo) renewLink(ctx context.Context, since int, res LoginResult, accountID int64, token *oauth2.Token) {
	f.mu.Lock()
	defer f.mu.Unlock()

	if f.gen != since {
		return
	}

	linkedTo, linkedID, err := f.store.LinkedAccount(ctx, forgejoForge)
	if errors.Is(err, settings.ErrNotFound) {
		return
	}

	if err != nil {
		slog.Warn("oauth: could not read the link to renew at sign-in", "error", err)

		return
	}

	if linkedID == 0 || linkedID != accountID || strings.TrimSuffix(linkedTo, "/") != strings.TrimSuffix(res.Instance, "/") {
		return
	}

	clientID, err := f.storedClientID(ctx)
	if err != nil {
		slog.Warn("oauth: could not read the link to renew at sign-in", "error", err)

		return
	}

	if clientID != res.ClientID {
		return
	}

	if err := f.store.SaveOAuthToken(ctx, forgejoForge, linkedTo, token); err != nil {
		slog.Warn("oauth: could not store the pair from the sign-in", "error", err)

		return
	}

	f.signInPairs++
	f.source = nil

	if f.clients == nil {
		return
	}

	granted := slices.Contains(res.Scopes, ForgejoNotificationScope)
	if err := f.clients.SaveForgejoNotificationGrant(ctx, res.Instance, res.ClientID, granted); err != nil {
		slog.Warn("oauth: could not record the sign-in's scopes", "error", err)
	}
}
