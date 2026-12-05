package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"github.com/alrayyes/forge-dashboard/internal/api"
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
	// Source is "saved", "server" or "" for none.
	Source string
}

// githubAppStore is what loadGitHubApp reads the saved app from.
type githubAppStore interface {
	GitHubApp(ctx context.Context) (settings.GitHubApp, bool, error)
}

// pickGitHubApp applies the precedence: an app saved in the UI, then the
// server's GITHUB_APP_* variables, then none.
func pickGitHubApp(server githubAppIdentity, saved settings.GitHubApp, found bool) githubAppIdentity {
	if !found {
		if server.ID != 0 {
			server.Source = "server"
		}

		return server
	}

	return githubAppIdentity{
		ID: saved.ID, PrivateKeyPEM: []byte(saved.PrivateKeyPEM), Slug: saved.Slug,
		ClientID: saved.ClientID, ClientSecret: saved.ClientSecret, Source: "saved",
	}
}

// loadGitHubApp reads the saved app, if any, and picks it over server. A saved
// app that can't be opened (no ENCRYPTION_KEY, or another key than the one that
// sealed it) doesn't stop the start: the server's app, or none, applies, and
// the log says how to recover. Any other failure to read stops it. The error
// names no secret.
func loadGitHubApp(ctx context.Context, store githubAppStore, server githubAppIdentity) (githubAppIdentity, error) {
	saved, found, err := store.GitHubApp(ctx)
	if errors.Is(err, settings.ErrGitHubAppUnreadable) {
		slog.Error("the GitHub App saved in the board can't be read with this ENCRYPTION_KEY, so it is ignored; set the key it was saved with, or remove it under Settings (DELETE /api/v1/connections/github/app)")

		return pickGitHubApp(server, settings.GitHubApp{}, false), nil
	}

	if err != nil {
		return githubAppIdentity{}, fmt.Errorf("read the saved GitHub App: %w", err)
	}

	return pickGitHubApp(server, saved, found), nil
}

// applyGitHubApp feeds the app the board picked, and the server's own, into
// deps: what the setup page and the settings read the App from.
func applyGitHubApp(d *api.Deps, picked, server githubAppIdentity) {
	d.GitHubAppConfigured = picked.ID != 0
	d.GitHubAppSlug = picked.Slug
	d.GitHubAppID = picked.ID
	d.GitHubAppClientID = picked.ClientID
	d.GitHubAppSource = picked.Source
	d.GitHubServerApp = api.ServerGitHubApp{ID: server.ID, ClientID: server.ClientID, Slug: server.Slug}
}
