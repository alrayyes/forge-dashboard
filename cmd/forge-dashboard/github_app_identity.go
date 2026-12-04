package main

import (
	"context"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// githubAppIdentity is the GitHub App the board acts as: what reads, installation
// tokens and the sign-in use.
type githubAppIdentity struct {
	ID            int64
	PrivateKeyPEM []byte
	Slug          string
	ClientID      string
	ClientSecret  string
}

// githubAppStore is what loadGitHubApp reads the saved app from.
type githubAppStore interface {
	GitHubApp(ctx context.Context) (settings.GitHubApp, bool, error)
}

// pickGitHubApp applies the precedence: an app saved in the UI, then the
// server's GITHUB_APP_* variables, then none.
func pickGitHubApp(server githubAppIdentity, saved settings.GitHubApp, found bool) githubAppIdentity {
	if !found {
		return server
	}

	return githubAppIdentity{
		ID: saved.ID, PrivateKeyPEM: []byte(saved.PrivateKeyPEM), Slug: saved.Slug,
		ClientID: saved.ClientID, ClientSecret: saved.ClientSecret,
	}
}

// loadGitHubApp reads the saved app, if any, and picks it over server. The
// error names no secret.
func loadGitHubApp(ctx context.Context, store githubAppStore, server githubAppIdentity) (githubAppIdentity, error) {
	saved, found, err := store.GitHubApp(ctx)
	if err != nil {
		return githubAppIdentity{}, fmt.Errorf("read the saved GitHub App: %w", err)
	}

	return pickGitHubApp(server, saved, found), nil
}
