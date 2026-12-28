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
	// SavedUnreadable is set when an App is saved but can't be opened, so there
	// is none in use. What it granted may still be stored.
	SavedUnreadable bool
}

// githubAppStore is what loadGitHubApp reads the saved app from.
type githubAppStore interface {
	GitHubApp(ctx context.Context) (settings.GitHubApp, bool, error)
}

// loadGitHubApp reads the app saved in the UI, the only one there is (#8438).
// A saved app that can't be opened (no ENCRYPTION_KEY, or another key than the
// one that sealed it) doesn't stop the start: there is then no app, and the log
// says how to recover. Any other failure to read stops it. The error names no
// secret.
func loadGitHubApp(ctx context.Context, store githubAppStore) (githubAppIdentity, error) {
	saved, found, err := store.GitHubApp(ctx)
	if errors.Is(err, settings.ErrGitHubAppUnreadable) {
		slog.Error("the GitHub App saved in the board can't be read with this ENCRYPTION_KEY, so GitHub is not configured; set the key it was saved with, or remove it under Settings (DELETE /api/v1/connections/github/app)")

		return githubAppIdentity{SavedUnreadable: true}, nil
	}

	if err != nil {
		return githubAppIdentity{}, fmt.Errorf("read the saved GitHub App: %w", err)
	}

	// An App being replaced that GitHub no longer knows can do nothing, so the
	// board runs with none until the new one is saved.
	if !found || saved.Replacing == settings.ReplacingOldAppGone {
		return githubAppIdentity{}, nil
	}

	return githubAppIdentity{
		ID: saved.ID, PrivateKeyPEM: []byte(saved.PrivateKeyPEM), Slug: saved.Slug,
		ClientID: saved.ClientID, ClientSecret: saved.ClientSecret,
	}, nil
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
func startGitHubApp(ctx context.Context, store githubAppStarter) (githubAppIdentity, error) {
	picked, err := loadGitHubApp(ctx, store)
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
// forgotten, as when the app is changed in the board: the new app can't use
// them. The old grant can't be revoked from here, since the old
// client secret is gone, so the log says to revoke it by hand. With a saved app
// that can't be opened nothing changes. The choices and the webhook token and
// secret are never touched. The log names no secret.
func reconcileGitHubApp(ctx context.Context, store githubAppReconciler, picked githubAppIdentity) error {
	if picked.SavedUnreadable {
		return nil
	}

	result, err := store.ReconcileGitHubApp(ctx, picked.ID)
	if err != nil {
		return fmt.Errorf("check the GitHub App against what is stored: %w", err)
	}

	if result.Unchecked {
		slog.Warn("a GitHub sign-in is stored from before the board recorded which App it belongs to, so it could not be checked against the App now in use and was kept; if it belongs to another App, remove it with Disconnect on the Account page")
	}

	if result.Forgot {
		slog.Warn("the GitHub App changed since the last start, so the linked GitHub sign-in and the installations of the old app were removed; the old grant was not revoked, so revoke it under GitHub's Settings, Applications, Authorized GitHub Apps")
	}

	return nil
}
