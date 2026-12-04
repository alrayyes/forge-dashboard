package main

import (
	"context"
	"errors"
	"fmt"
	"sync"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// githubAppRuntimeStore is what the runtime reads and changes in the store.
type githubAppRuntimeStore interface {
	githubAppStore
	HasOAuthToken(ctx context.Context, forge string) (bool, error)
	ForgetGitHubAppGrants(ctx context.Context) error
}

// githubAppRuntime is the GitHub App the running board acts as. Saving or
// removing an App in the UI calls Apply, so the change needs no restart.
type githubAppRuntime struct {
	store  githubAppRuntimeStore
	server githubAppIdentity
	oauth  *oauth.GitHub

	// applyMu makes one Apply at a time; mu guards cur for the readers.
	applyMu sync.Mutex
	mu      sync.RWMutex
	cur     githubAppIdentity
}

// newGitHubAppRuntime starts on current, the App picked at start-up.
func newGitHubAppRuntime(store githubAppRuntimeStore, server, current githubAppIdentity, gh *oauth.GitHub) *githubAppRuntime {
	return &githubAppRuntime{store: store, server: server, cur: current, oauth: gh}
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

// Current is the App in use now.
func (r *githubAppRuntime) Current() api.GitHubAppInUse {
	cur := r.identity()

	return api.GitHubAppInUse{
		Configured: cur.ID != 0, Source: cur.Source, ID: cur.ID, ClientID: cur.ClientID, Slug: cur.Slug,
		Server: api.ServerGitHubApp{ID: r.server.ID, ClientID: r.server.ClientID, Slug: r.server.Slug},
	}
}

// Apply reads the saved App again and switches to what the precedence picks.
// A different App ID ends the sign-in and forgets the installations, which the
// old App granted and the new one can't use: GitHub is asked to revoke the
// grant first, as the old client. The same ID with new secrets keeps both. A
// failure to read the saved App changes nothing.
func (r *githubAppRuntime) Apply(ctx context.Context) (api.GitHubAppApplied, error) {
	r.applyMu.Lock()
	defer r.applyMu.Unlock()

	next, err := loadGitHubApp(ctx, r.store, r.server)
	if err != nil {
		return api.GitHubAppApplied{}, err
	}

	var applied api.GitHubAppApplied

	prev := r.identity()
	if next.ID != prev.ID {
		if applied, err = r.forgetGrants(ctx, prev); err != nil {
			return api.GitHubAppApplied{}, err
		}
	}

	r.oauth.Reconfigure(next.ClientID, next.ClientSecret)

	r.mu.Lock()
	r.cur = next
	r.mu.Unlock()

	return applied, nil
}

// forgetGrants revokes the sign-in at GitHub, when there is one, and removes it
// and the installations from the store. A refused revocation still removes them.
func (r *githubAppRuntime) forgetGrants(ctx context.Context, prev githubAppIdentity) (api.GitHubAppApplied, error) {
	linked, err := r.store.HasOAuthToken(ctx, "github")
	if err != nil {
		return api.GitHubAppApplied{}, fmt.Errorf("read the GitHub sign-in: %w", err)
	}

	err = r.oauth.DisconnectWith(ctx, r.store.ForgetGitHubAppGrants)

	applied := api.GitHubAppApplied{SignInRemoved: prev.ID != 0}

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
