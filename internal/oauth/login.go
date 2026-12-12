package oauth

import (
	"context"
	"errors"
	"strings"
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
// instance. A link made with a public client signs in with that same client,
// so the forge sees the application the owner already approved.
func (f *Forgejo) BeginLogin(ctx context.Context, instance, client, next string) (authorizeURL, browser string, err error) {
	if f == nil {
		return "", "", ErrNotConfigured
	}

	instance = strings.TrimSuffix(instance, "/")

	clientID, err := f.LinkedClientID(ctx, instance)
	if err != nil {
		return "", "", err
	}

	if clientID != "" {
		return f.flow.BeginLoginAs(endpoint(instance), instance, clientID, ForgejoScopes(), client, next)
	}

	if !f.Configured() {
		return "", "", ErrNotConfigured
	}

	return f.flow.BeginLogin(endpoint(instance), instance, client, next)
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

// FinishLogin is GitHub.FinishLogin for the Forgejo instance the attempt named.
func (f *Forgejo) FinishLogin(ctx context.Context, state, browser, code string) (LoginIdentity, error) {
	token, res, err := f.flow.CompleteLogin(ctx, state, browser, code)
	if err != nil {
		return LoginIdentity{}, err
	}

	who, err := readAccount(ctx, res.Instance, token.AccessToken)
	if err != nil {
		return LoginIdentity{}, err
	}

	return LoginIdentity{Instance: res.Instance, AccountID: who.ID, Next: res.Next}, nil
}
