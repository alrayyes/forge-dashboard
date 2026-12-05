package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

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
	// SavedUnreadable is set when an App is saved but can't be opened, so the
	// server's App, or none, stands in for it. What it granted may still be
	// stored.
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

// githubAppStarter is what startGitHubApp needs: the saved app, and the
// reconcile of what is stored against the app picked.
type githubAppStarter interface {
	githubAppStore
	githubAppReconciler
}

// startGitHubApp picks the app the board runs as and then reconciles what is
// stored against it, in that order. main calls this one function, so a test
// can fail when the reconcile is skipped or run against the wrong app.
func startGitHubApp(ctx context.Context, store githubAppStarter, server githubAppIdentity) (githubAppIdentity, error) {
	picked, err := loadGitHubApp(ctx, store, server)
	if err != nil {
		return githubAppIdentity{}, err
	}

	if err := reconcileGitHubApp(ctx, store, picked); err != nil {
		return githubAppIdentity{}, err
	}

	return picked, nil
}

// githubAppReconciler is what reconcileGitHubApp asks the store to do.
type githubAppReconciler interface {
	ReconcileGitHubApp(ctx context.Context, appID int64) (settings.GitHubAppReconcile, error)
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

	result, err := store.ReconcileGitHubApp(ctx, picked.ID)
	if err != nil {
		return fmt.Errorf("check the GitHub App against what is stored: %w", err)
	}

	if result.Unchecked {
		slog.Warn("a GitHub sign-in is stored from before the board recorded which App it belongs to, so it could not be checked against the App now in use and was kept; if it belongs to another App, remove it with Disconnect under Settings")
	}

	if result.Forgot {
		slog.Warn("the GitHub App changed since the last start, so the linked GitHub sign-in and the installations of the old app were removed; the old grant was not revoked, so revoke it under GitHub's Settings, Applications, Authorized GitHub Apps")
	}

	return nil
}
