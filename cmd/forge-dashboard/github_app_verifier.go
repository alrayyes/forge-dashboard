package main

import (
	"context"
	"errors"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/github"
)

// githubAppVerifier adapts the GitHub client's answer to what the API reads.
type githubAppVerifier struct {
	inner interface {
		Verify(ctx context.Context, appID int64, privateKeyPEM string) (github.AppIdentity, error)
		VerifyClientID(ctx context.Context, clientID, privateKeyPEM string) (github.AppIdentity, error)
		InstallationPermissions(ctx context.Context, appID int64, privateKeyPEM string, installationID int64) (github.InstallationGrant, error)
		AccountType(ctx context.Context, login string) (string, error)
	}
}

func (v githubAppVerifier) Verify(ctx context.Context, appID int64, privateKeyPEM string) (api.GitHubAppIdentity, error) {
	return apiIdentity(v.inner.Verify(ctx, appID, privateKeyPEM))
}

// VerifyClientID asks who an App is when only its client ID is known.
func (v githubAppVerifier) VerifyClientID(ctx context.Context, clientID, privateKeyPEM string) (api.GitHubAppIdentity, error) {
	return apiIdentity(v.inner.VerifyClientID(ctx, clientID, privateKeyPEM))
}

func apiIdentity(got github.AppIdentity, err error) (api.GitHubAppIdentity, error) {
	switch {
	case errors.Is(err, github.ErrAppKeyInvalid):
		return api.GitHubAppIdentity{}, api.ErrGitHubAppKeyInvalid
	case errors.Is(err, github.ErrAppKeyRejected):
		return api.GitHubAppIdentity{}, api.ErrGitHubAppKeyRejected
	case errors.Is(err, github.ErrAppNotFound):
		return api.GitHubAppIdentity{}, errors.Join(api.ErrGitHubAppUnreachable, api.ErrGitHubAppUnknown, err)
	case err != nil:
		return api.GitHubAppIdentity{}, errors.Join(api.ErrGitHubAppUnreachable, err)
	}

	return api.GitHubAppIdentity{ID: got.ID, ClientID: got.ClientID, Slug: got.Slug, Name: got.Name, Owner: got.Owner, OwnerType: got.OwnerType, Permissions: got.Permissions}, nil
}

// InstallationPermissions reads what one installation has accepted.
func (v githubAppVerifier) InstallationPermissions(ctx context.Context, appID int64, privateKeyPEM string, installationID int64) (api.InstallationGrant, error) {
	got, err := v.inner.InstallationPermissions(ctx, appID, privateKeyPEM, installationID)

	switch {
	case errors.Is(err, github.ErrAppKeyInvalid):
		return api.InstallationGrant{}, api.ErrGitHubAppKeyInvalid
	case errors.Is(err, github.ErrAppKeyRejected):
		return api.InstallationGrant{}, api.ErrGitHubAppKeyRejected
	case err != nil:
		return api.InstallationGrant{}, errors.Join(api.ErrGitHubAppUnreachable, err)
	}

	return api.InstallationGrant{Permissions: got.Permissions, SettingsURL: got.SettingsURL, AccountType: got.AccountType}, nil
}

// AccountType reads whether a login is a person or an organization.
func (v githubAppVerifier) AccountType(ctx context.Context, login string) (string, error) {
	got, err := v.inner.AccountType(ctx, login)
	if err != nil {
		return "", errors.Join(api.ErrGitHubAppUnreachable, err)
	}

	return got, nil
}
