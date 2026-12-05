package main

import (
	"context"
	"errors"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/github"
)

var (
	errManifestExchange = errors.New("GitHub did not turn the manifest code into an App")
	errHookConfig       = errors.New("GitHub did not accept the webhook address")
)

// githubAppCreator adapts the GitHub client's manifest calls to what the API
// reads. It drops the GitHub client's error values: the API only needs to know
// it failed, and says nothing more to the browser.
type githubAppCreator struct {
	inner interface {
		Convert(ctx context.Context, code string) (github.CreatedApp, error)
		SetHookConfig(ctx context.Context, appID int64, privateKeyPEM, hookURL, secret string) error
	}
}

func (c githubAppCreator) Convert(ctx context.Context, code string) (api.CreatedGitHubApp, error) {
	got, err := c.inner.Convert(ctx, code)
	if err != nil {
		return api.CreatedGitHubApp{}, errManifestExchange
	}

	return api.CreatedGitHubApp{
		ID: got.ID, ClientID: got.ClientID, Slug: got.Slug, Name: got.Name, Owner: got.Owner,
		ClientSecret: got.ClientSecret, PrivateKeyPEM: got.PrivateKeyPEM, WebhookSecret: got.WebhookSecret,
	}, nil
}

func (c githubAppCreator) SetHookConfig(ctx context.Context, appID int64, privateKeyPEM, hookURL, secret string) error {
	if err := c.inner.SetHookConfig(ctx, appID, privateKeyPEM, hookURL, secret); err != nil {
		return errHookConfig
	}

	return nil
}
