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
func (g *GitHub) BeginLogin(next string) (authorizeURL, browser string, err error) {
	if !g.Configured() {
		return "", "", ErrNotConfigured
	}

	return g.flow.BeginLogin(g.flow.base().Endpoint, "", next)
}

// BeginLogin starts a sign-in to the dashboard with the account linked on
// instance. A link made with a public client signs in with that same client,
// so the forge sees the application the owner already approved.
func (f *Forgejo) BeginLogin(ctx context.Context, instance, next string) (authorizeURL, browser string, err error) {
	if f == nil {
		return "", "", ErrNotConfigured
	}

	instance = strings.TrimSuffix(instance, "/")

	clientID, err := f.LinkedClientID(ctx, instance)
	if err != nil {
		return "", "", err
	}

	if clientID != "" {
		return f.flow.BeginLoginAs(endpoint(instance), instance, clientID, ForgejoScopes(), next)
	}

	if !f.Configured() {
		return "", "", ErrNotConfigured
	}

	return f.flow.BeginLogin(endpoint(instance), instance, next)
}
