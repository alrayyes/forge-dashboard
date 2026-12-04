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
	// SavedUnreadable is true when an app is saved but could not be opened, so
	// the app here is the server's or none, though the sign-in belongs to the
	// saved one.
	SavedUnreadable bool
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

		picked := pickGitHubApp(server, settings.GitHubApp{}, false)
		picked.SavedUnreadable = true

		return picked, nil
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

// githubAppReconciler is what reconcileGitHubApp asks the store to do.
type githubAppReconciler interface {
	ReconcileGitHubApp(ctx context.Context, appID int64) (forgot bool, err error)
}

// reconcileGitHubApp makes what is stored for GitHub match the app the board
// starts as. A sign-in and installations recorded under another App ID are
// forgotten, as when the app is changed in the board: the server's
// GITHUB_APP_ID can change while a sign-in for the old app is stored, and the
// new app can't use it. The old grant can't be revoked from here, since the old
// client secret is gone, so the log says to revoke it by hand. With a saved app
// that can't be opened nothing changes. The personal access token, the choices
// and the webhook token and secret are never touched. The log names no secret.
func reconcileGitHubApp(ctx context.Context, store githubAppReconciler, picked githubAppIdentity) error {
	if picked.SavedUnreadable {
		return nil
	}

	forgot, err := store.ReconcileGitHubApp(ctx, picked.ID)
	if err != nil {
		return fmt.Errorf("check the GitHub App against what is stored: %w", err)
	}

	if forgot {
		slog.Warn("the GitHub App changed since the last start, so the linked GitHub sign-in and the installations of the old app were removed; the old grant was not revoked, so revoke it under GitHub's Settings, Applications, Authorized GitHub Apps")
	}

	return nil
}
