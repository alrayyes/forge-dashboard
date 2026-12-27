package main

import (
	"context"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// accessTokens reads an organization's approved tokens with the installation's
// own token, built and counted as the billing reads are.
type accessTokens struct{ installation actionsBilling }

// ReadAccessTokens reads org's approved tokens.
func (a accessTokens) ReadAccessTokens(ctx context.Context, appID int64, privateKeyPEM string, installationID int64, org string) ([]dashboard.AccessToken, error) {
	client, err := a.installation.client(appID, privateKeyPEM, installationID)
	if err != nil {
		return nil, err
	}

	return client.ReadAccessTokens(ctx, org) //nolint:wrapcheck // already says what failed
}
