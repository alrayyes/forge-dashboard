package oauth

import (
	"context"
	"strings"
)

// BeginLogin starts a sign-in to the dashboard with the linked GitHub account.
// It returns the consent page URL and the secret the browser keeps in a
// cookie. It is Flow.BeginLogin for GitHub: no scope is sent.
func (g *GitHub) BeginLogin(next string) (authorizeURL, browser string, err error) {
	return g.flow.BeginLogin(g.flow.base().Endpoint, "", next)
}

// BeginLogin starts a sign-in to the dashboard with the account linked on
// instance. A link made with a public client signs in with that same client,
// so the forge sees the application the owner already approved.
func (f *Forgejo) BeginLogin(ctx context.Context, instance, next string) (authorizeURL, browser string, err error) {
	instance = strings.TrimSuffix(instance, "/")

	clientID, err := f.LinkedClientID(ctx, instance)
	if err != nil {
		return "", "", err
	}

	if clientID != "" {
		return f.flow.BeginLoginAs(endpoint(instance), instance, clientID, ForgejoScopes(), next)
	}

	return f.flow.BeginLogin(endpoint(instance), instance, next)
}
