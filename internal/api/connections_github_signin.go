package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// saveSignInInstallations saves the installations the account that just signed
// in already has. GitHub redirects to the Setup URL, and sends the webhook, only
// when one is installed or changed. An error leaves the saving to the next setup
// read that can list them. A disconnect since epoch wins, and is no error.
func saveSignInInstallations(ctx context.Context, deps Deps, epoch uint64) error {
	listed, err := deps.GitHubOAuth.UserInstallations(ctx)
	if err == nil {
		err = saveListedInstallations(ctx, deps, epoch, listed)
	}
	if errors.Is(err, oauth.ErrNotConnected) {
		return nil
	}

	deps.installationsPending.Store(err != nil)
	if err != nil {
		slog.Warn("github sign-in: could not save the account's installations")
	}

	return err
}

// savePendingInstallations does what a sign-in could not. Only the first read
// to succeed rebuilds the sources.
func savePendingInstallations(ctx context.Context, deps Deps, epoch uint64, listed []oauth.UserInstallation) {
	if !deps.installationsPending.Load() {
		return
	}

	if err := saveListedInstallations(ctx, deps, epoch, listed); err != nil {
		slog.Warn("setup: could not save the account's installations")

		return
	}

	if deps.installationsPending.CompareAndSwap(true, false) {
		// Nothing else will rebuild, so this reader leaving mustn't stop it.
		rebuildSources(context.WithoutCancel(ctx), deps)
	}
}

// saveListedInstallations stores what GitHub listed, unless there has been a
// disconnect since epoch.
func saveListedInstallations(ctx context.Context, deps Deps, epoch uint64, listed []oauth.UserInstallation) error {
	err := deps.GitHubOAuth.UnlessDisconnected(epoch, func() error {
		return storeInstallations(ctx, deps.SettingsStore, listed)
	})
	if err != nil {
		return fmt.Errorf("save installations: %w", err)
	}

	return nil
}

// storeInstallations saves each listed installation. It also lifts a stored
// suspension GitHub no longer reports, in case the webhook that says so never
// arrived.
func storeInstallations(ctx context.Context, store *settings.Store, listed []oauth.UserInstallation) error {
	suspended, err := suspendedInstallations(ctx, store)
	if err != nil {
		return err
	}

	for _, in := range listed {
		if in.ID <= 0 || in.ID > maxInstallationID {
			continue
		}

		status := settings.InstallationConnected
		if in.Suspended {
			status = settings.InstallationSuspended
		}

		err := store.SaveInstallation(ctx, settings.Installation{ID: in.ID, AccountLogin: in.AccountLogin, Status: status})
		if err != nil {
			return fmt.Errorf("save installation: %w", err)
		}

		if !in.Suspended && suspended[in.ID] {
			if err := store.SetInstallationSuspended(ctx, in.ID, false); err != nil {
				return fmt.Errorf("lift suspension: %w", err)
			}
		}
	}

	return nil
}

// suspendedInstallations are the IDs stored as suspended.
func suspendedInstallations(ctx context.Context, store *settings.Store) (map[int64]bool, error) {
	stored, err := store.Installations(ctx)
	if err != nil {
		return nil, fmt.Errorf("read installations: %w", err)
	}

	out := map[int64]bool{}
	for _, in := range stored {
		if in.Status == settings.InstallationSuspended {
			out[in.ID] = true
		}
	}

	return out, nil
}

// refreshSavedSuspensions makes each saved installation's suspension match what
// GitHub just listed, so the board, which reads the saved state, agrees with the
// setup read even when the webhook announcing a change never arrived. Sources
// are rebuilt only when something changed. A failure keeps the saved state.
func refreshSavedSuspensions(ctx context.Context, deps Deps, epoch uint64, listed []oauth.UserInstallation) {
	changed := false
	err := deps.GitHubOAuth.UnlessDisconnected(epoch, func() error {
		stored, err := deps.SettingsStore.Installations(ctx)
		if err != nil {
			return fmt.Errorf("read installations: %w", err)
		}

		now := map[int64]bool{}
		for _, in := range listed {
			now[in.ID] = in.Suspended
		}

		for _, in := range stored {
			suspended, known := now[in.ID]
			if !known || suspended == (in.Status == settings.InstallationSuspended) {
				continue
			}

			if err := deps.SettingsStore.SetInstallationSuspended(ctx, in.ID, suspended); err != nil {
				return fmt.Errorf("refresh suspension: %w", err)
			}

			changed = true
		}

		return nil
	})
	if err != nil {
		slog.Warn("setup: could not refresh the saved installations")
	}

	if changed {
		rebuildSources(context.WithoutCancel(ctx), deps)
	}
}
