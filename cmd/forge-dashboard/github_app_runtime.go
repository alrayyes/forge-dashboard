package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// githubAppRuntimeStore is what the runtime reads and changes in the store.
type githubAppRuntimeStore interface {
	githubAppStore
	HasOAuthToken(ctx context.Context, forge string) (bool, error)
	CheckDisconnect(ctx context.Context, forge string, forgeSession bool) error
	ForgetGitHubAppGrants(ctx context.Context, nextAppID int64) error
	DeleteGitHubApp(ctx context.Context) error
	ReconcileGitHubApp(ctx context.Context, appID int64) (settings.GitHubAppReconcile, error)
	DeleteGitHubAppAndGrants(ctx context.Context, nextAppID int64) error
}

// githubAppRuntime is the GitHub App the running board acts as. Saving or
// removing an App in the UI calls Apply, so the change needs no restart.
type githubAppRuntime struct {
	store githubAppRuntimeStore
	oauth *oauth.GitHub

	// applyMu makes one Apply at a time; mu guards cur for the readers.
	applyMu sync.Mutex
	mu      sync.RWMutex
	cur     githubAppIdentity
}

// newGitHubAppRuntime starts on current, the App picked at start-up.
func newGitHubAppRuntime(store githubAppRuntimeStore, current githubAppIdentity, gh *oauth.GitHub) *githubAppRuntime {
	return &githubAppRuntime{store: store, cur: current, oauth: gh}
}

func (r *githubAppRuntime) identity() githubAppIdentity {
	r.mu.RLock()
	defer r.mu.RUnlock()

	return r.cur
}

// app is the id and private key reads and installation tokens use now.
func (r *githubAppRuntime) app() (int64, []byte) {
	cur := r.identity()

	return cur.ID, cur.PrivateKeyPEM
}

// ownBot is the URL name of the App in use now, which is the bot login the
// forge reports when this app arms a merge, and whether an App is in use at all.
func (r *githubAppRuntime) ownBot() (slug string, appInUse bool) {
	cur := r.identity()

	return cur.Slug, cur.ID != 0
}

// Current is the App in use now.
func (r *githubAppRuntime) Current() api.GitHubAppInUse {
	cur := r.identity()

	return api.GitHubAppInUse{
		Configured: cur.ID != 0, ID: cur.ID, ClientID: cur.ClientID, Slug: cur.Slug,
	}
}

// Apply reads the saved App again and switches to it. A different App ID ends the sign-in and forgets the installations, which the
// old App granted and the new one can't use: GitHub is asked to revoke the
// grant first, as the old client. The same ID with new secrets keeps both. A
// failure to read the saved App changes nothing. With no App in use before,
// the store says what belongs to the new one (adopt).
func (r *githubAppRuntime) Apply(ctx context.Context) (api.GitHubAppApplied, error) {
	r.applyMu.Lock()
	defer r.applyMu.Unlock()

	next, err := loadGitHubApp(ctx, r.store)
	if err != nil {
		return api.GitHubAppApplied{}, err
	}

	if prev := r.identity(); prev.ID == 0 && !prev.SavedUnreadable && next.ID != 0 {
		return r.adopt(ctx, next)
	}

	return r.switchTo(ctx, next, func(ctx context.Context) error {
		return r.store.ForgetGitHubAppGrants(ctx, next.ID)
	}, nil)
}

// adopt makes next the App in use when there was none. What is stored may be
// next's own, left by a board that GITHUB_APP_* configured, so it goes only
// when it was recorded under another App. No client was in use to revoke as.
func (r *githubAppRuntime) adopt(ctx context.Context, next githubAppIdentity) (api.GitHubAppApplied, error) {
	result, err := r.store.ReconcileGitHubApp(ctx, next.ID)
	if err != nil {
		return api.GitHubAppApplied{}, fmt.Errorf("check the GitHub App against what is stored: %w", err)
	}

	if result.Unchecked {
		slog.Warn("a GitHub sign-in is stored from before the board recorded which App it belongs to, so it could not be checked against the App now in use and was kept; if it belongs to another App, remove it with Disconnect on the Account page")
	}

	r.use(next)

	return api.GitHubAppApplied{SignInRemoved: result.Forgot}, nil
}

// Remove deletes the saved App, which leaves none. When one was in use, or the
// saved one couldn't be opened, what it granted goes in the same transaction as the App, after GitHub is asked to
// revoke the grant. Removing nothing is not an error, so a failed attempt can
// be repeated.
func (r *githubAppRuntime) Remove(ctx context.Context) (api.GitHubAppApplied, error) {
	r.applyMu.Lock()
	defer r.applyMu.Unlock()

	var next githubAppIdentity

	return r.switchTo(ctx, next, func(ctx context.Context) error {
		return r.store.DeleteGitHubAppAndGrants(ctx, next.ID)
	}, r.store.DeleteGitHubApp)
}

// grantsEnd is whether going from prev to next leaves the sign-in and
// installations without an App they belong to.
func (r *githubAppRuntime) grantsEnd(prev, next githubAppIdentity) bool {
	return next.ID != prev.ID || (prev.SavedUnreadable && !next.SavedUnreadable)
}

// switchTo makes next the App in use. When the grants end, remove deletes them;
// when they stay, keep (nil for none) is called instead.
func (r *githubAppRuntime) switchTo(ctx context.Context, next githubAppIdentity, remove, keep func(context.Context) error) (api.GitHubAppApplied, error) {
	var applied api.GitHubAppApplied

	prev := r.identity()
	if r.grantsEnd(prev, next) {
		var err error
		if applied, err = r.forgetGrants(ctx, prev, remove); err != nil {
			return api.GitHubAppApplied{}, err
		}
	} else if keep != nil {
		if err := keep(ctx); err != nil {
			return api.GitHubAppApplied{}, fmt.Errorf("remove the saved GitHub App: %w", err)
		}
	}

	r.use(next)

	return applied, nil
}

// use puts next in use.
func (r *githubAppRuntime) use(next githubAppIdentity) {
	r.oauth.Reconfigure(next.ClientID, next.ClientSecret)

	r.mu.Lock()
	r.cur = next
	r.mu.Unlock()
}

// forgetGrants revokes the sign-in at GitHub, when there is one and an App to
// revoke it as, and calls remove to delete it and the installations. A refused
// revocation still removes them. SignInRemoved is whether a sign-in was there
// to remove; Revoked stays nil when no revocation was tried.
func (r *githubAppRuntime) forgetGrants(ctx context.Context, prev githubAppIdentity, remove func(context.Context) error) (api.GitHubAppApplied, error) {
	linked, err := r.store.HasOAuthToken(ctx, "github")
	if err != nil {
		return api.GitHubAppApplied{}, fmt.Errorf("read the GitHub sign-in: %w", err)
	}

	// Before the revocation: remove refuses to end the only way in, too.
	if err := r.store.CheckDisconnect(ctx, "github", false); err != nil {
		return api.GitHubAppApplied{}, fmt.Errorf("remove what the old GitHub App granted: %w", err)
	}

	applied := api.GitHubAppApplied{SignInRemoved: linked}

	if prev.ID == 0 {
		// No App was in use, so no client to revoke the grant as.
		if err := remove(ctx); err != nil {
			return api.GitHubAppApplied{}, fmt.Errorf("remove what the old GitHub App granted: %w", err)
		}

		return applied, nil
	}

	err = r.oauth.DisconnectWith(ctx, remove)

	switch {
	case err == nil:
		if linked {
			revoked := true
			applied.Revoked = &revoked
		}
	case errors.Is(err, oauth.ErrNotRevoked):
		revoked := false
		applied.Revoked = &revoked
	default:
		return api.GitHubAppApplied{}, fmt.Errorf("remove what the old GitHub App granted: %w", err)
	}

	return applied, nil
}

var _ githubAppRuntimeStore = (*settings.Store)(nil)
