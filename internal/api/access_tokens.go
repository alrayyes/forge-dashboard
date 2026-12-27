package api

import (
	"context"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

const (
	// accessTokensTTL is how long a read of an organization's tokens stands.
	// No webhook tells of an expiry, so they are read a few times a day.
	accessTokensTTL = 6 * time.Hour
	// accessTokensRetry is shorter, so a permission just accepted or a passing
	// failure shows soon.
	accessTokensRetry = 15 * time.Minute
)

// expiringAccessTokens matches components.schemas.ExpiringAccessTokens.
type expiringAccessTokens struct {
	Tokens []dashboard.ExpiringAccessToken `json:"tokens"`
}

// TokenReads is when each installation's tokens were last asked for, so the
// page and the watch share one read.
type TokenReads struct {
	mu      sync.Mutex
	entries map[allowanceKey]*tokenRead
}

// tokenRead is one installation's last answer. Its mutex is held while GitHub
// is asked, so concurrent readers share a call.
type tokenRead struct {
	mu            sync.Mutex
	until         time.Time
	granted, read bool
}

// NewTokenReads builds an empty TokenReads.
func NewTokenReads() *TokenReads {
	return &TokenReads{entries: map[allowanceKey]*tokenRead{}}
}

func (r *TokenReads) entry(key allowanceKey) *tokenRead {
	r.mu.Lock()
	defer r.mu.Unlock()
	e, ok := r.entries[key]
	if !ok {
		e = &tokenRead{}
		r.entries[key] = e
	}

	return e
}

// RetryFailed forgets the reads that weren't answered, so the next one asks
// again at once. A nil receiver holds none.
func (r *TokenReads) RetryFailed() {
	if r == nil {
		return
	}
	r.mu.Lock()
	entries := slices.Collect(maps.Values(r.entries))
	r.mu.Unlock()
	for _, e := range entries {
		e.mu.Lock()
		if e.granted && !e.read {
			e.until = time.Time{}
		}
		e.mu.Unlock()
	}
}

// readExpiringAccessTokens is the tokens about to expire, or just expired, of
// each organization that granted the permission. read is the organizations
// GitHub answered for, the only ones whose list says what is gone. One whose
// read fails keeps what was seen before. Token names and owners are never
// logged.
func readExpiringAccessTokens(ctx context.Context, deps Deps) (tokens []dashboard.ExpiringAccessToken, read []string, err error) {
	tokens, read, failed, err := listExpiringAccessTokens(ctx, deps)
	if err != nil {
		noteNeeds(ctx, deps, listAccessTokens, nil, true)

		return nil, nil, err
	}
	noteNeeds(ctx, deps, listAccessTokens, hiddenItems(settings.HiddenExpiringToken, tokens,
		func(t dashboard.ExpiringAccessToken) (dashboard.Forge, string, string) {
			return dashboard.ForgeGitHub, t.Org, t.HideID
		}), failed)

	return tokens, read, nil
}

// listExpiringAccessTokens does the reading for readExpiringAccessTokens.
// failed is set when a granted organization wasn't answered for.
func listExpiringAccessTokens(ctx context.Context, deps Deps) (tokens []dashboard.ExpiringAccessToken, read []string, failed bool, err error) {
	grants, canRead := deps.GitHubAppVerifier.(InstallationPermissionReader)
	appID, key, inUse := appKeyInUse(ctx, deps)
	if deps.AccessTokens == nil || deps.TokenReads == nil || !canRead || !inUse {
		return []dashboard.ExpiringAccessToken{}, nil, false, nil
	}
	stored, err := deps.SettingsStore.Installations(ctx)
	if err != nil {
		return nil, nil, false, err //nolint:wrapcheck // the store already says what failed
	}
	now := time.Now
	if deps.ManifestNow != nil {
		now = deps.ManifestNow
	}

	var seen []dashboard.AccessToken
	for _, in := range stored {
		if !in.Enabled || in.Hidden || in.Status != settings.InstallationConnected {
			continue
		}
		org := allowanceAccountName(in)
		granted, answered := refreshedAccessTokens(ctx, deps, grants, allowanceKey{app: appID, installation: in.ID}, key, org, now)
		if !granted {
			continue
		}
		remembered, err := deps.SettingsStore.AccessTokens(ctx, org)
		if err != nil {
			return nil, nil, false, err //nolint:wrapcheck // the store already says what failed
		}
		seen = append(seen, remembered...)
		if answered {
			read = append(read, org)
		} else {
			failed = true
		}
	}

	return dashboard.ExpiringAccessTokens(seen, now()), read, failed, nil
}

// refreshedAccessTokens refreshes what is remembered of org's tokens once the
// last answer is old.
func refreshedAccessTokens(ctx context.Context, deps Deps, grants InstallationPermissionReader, of allowanceKey, key, org string, now func() time.Time) (granted, read bool) {
	e := deps.TokenReads.entry(of)
	e.mu.Lock()
	defer e.mu.Unlock()
	if at := now(); !at.Before(e.until) {
		e.granted, e.read = refreshAccessTokens(ctx, deps, grants, of.app, key, of.installation, org, at)
		e.until = at.Add(accessTokensRetry)
		if e.read {
			e.until = at.Add(accessTokensTTL)
		}
	}

	return e.granted, e.read
}

// refreshAccessTokens asks GitHub for org's tokens and saves what to remember
// of them. granted is false where the installation can't be asked, and read
// where it wasn't answered. A permission that couldn't be read counts as
// granted, unanswered.
func refreshAccessTokens(ctx context.Context, deps Deps, grants InstallationPermissionReader, appID int64, key string, installationID int64, org string, now time.Time) (granted, read bool) {
	// On its own clock: a client that leaves must not leave a failure behind
	// for the next reader.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), allowanceReadTimeout)
	defer cancel()

	grant, err := grants.InstallationPermissions(ctx, appID, key, installationID)
	if err != nil {
		slog.WarnContext(ctx, "access tokens: could not read the installation's permissions", "installation", installationID, "error", err)

		// Not knowing is a failed read, so what was seen is kept and named.
		return true, false
	}
	if grant.AccountType == accountPerson || permissionRank[grant.Permissions["organization_personal_access_tokens"]] < permissionRank["read"] {
		return false, false
	}
	listed, err := deps.AccessTokens.ReadAccessTokens(ctx, appID, key, installationID, org)
	if err != nil {
		slog.WarnContext(ctx, "access tokens: could not read the list", "installation", installationID, "error", err)

		return true, false
	}
	seen, err := deps.SettingsStore.AccessTokens(ctx, org)
	if err == nil {
		err = deps.SettingsStore.SaveAccessTokens(ctx, org, dashboard.RememberAccessTokens(seen, listed, now))
	}
	if err != nil {
		slog.WarnContext(ctx, "access tokens: could not save the list", "installation", installationID, "error", err)

		return true, false
	}

	return true, true
}

// accessTokenHiding gives a token's organization, which stands where another
// item has its repository, and its hiding fields.
func accessTokenHiding(t *dashboard.ExpiringAccessToken) (string, *dashboard.Hiding) {
	return t.Org, &t.Hiding
}

// handleExpiringAccessTokens answers GET /api/v1/expiring-access-tokens.
func handleExpiringAccessTokens(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		tokens, read, err := readExpiringAccessTokens(r.Context(), deps)
		if err != nil {
			serverError(w, r, err, "could not read your settings")

			return
		}
		if err := markListed(r.Context(), deps, settings.HiddenExpiringToken, dashboard.ForgeGitHub, read, tokens, accessTokenHiding); err != nil {
			serverError(w, r, err, "could not read what is hidden")

			return
		}

		writeJSON(w, http.StatusOK, expiringAccessTokens{Tokens: tokens})
	}
}
