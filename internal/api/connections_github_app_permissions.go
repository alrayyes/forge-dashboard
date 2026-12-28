package api

import (
	"context"
	"fmt"
	"log/slog"
	"maps"
	"strings"
	"sync"
	"time"
)

// appPermissionCheckTimeout bounds the read of the app's permissions, so a slow
// GitHub makes them unchecked instead of holding the page. Deps can shorten it.
const appPermissionCheckTimeout = 5 * time.Second

// permissionCheckBound resolves Deps.PermissionCheckTimeout: zero or negative
// means the default, so a bad value can't expire every read at once.
func permissionCheckBound(configured time.Duration) time.Duration {
	if configured <= 0 {
		return appPermissionCheckTimeout
	}

	return configured
}

// appPermissionWarnWindow is how long a failed read is not warned about again,
// so a GitHub outage logs once, not once per status read.
const appPermissionWarnWindow = time.Minute

// permissionOutage tells when a failed permission read is worth a warning: the
// first of an outage, then once per window while it lasts.
type permissionOutage struct {
	now   func() time.Time
	mu    sync.Mutex
	quiet time.Time
}

func newPermissionOutage(now func() time.Time) *permissionOutage {
	if now == nil {
		now = time.Now
	}

	return &permissionOutage{now: now}
}

// failed reports whether this failure should be logged. A nil outage, as in
// Deps built without NewMux, warns every time.
func (o *permissionOutage) failed() bool {
	if o == nil {
		return true
	}

	o.mu.Lock()
	defer o.mu.Unlock()

	if o.now().Before(o.quiet) {
		return false
	}

	o.quiet = o.now().Add(appPermissionWarnWindow)

	return true
}

// recovered ends the outage, so the next failure warns again.
func (o *permissionOutage) recovered() {
	if o == nil {
		return
	}

	o.mu.Lock()
	defer o.mu.Unlock()

	o.quiet = time.Time{}
}

// permissionRank orders the levels GitHub reports; a higher one includes the
// lower. A level it doesn't know ranks as none.
var permissionRank = map[string]int{"read": 1, "write": 2, "admin": 3}

type requiredPermission struct {
	name     string
	level    string
	optional bool
	// upgrade is a level above one asked for earlier in the list, reported
	// only once the read below it is granted.
	upgrade bool
}

// requiredAppPermissions are what the board asks of an app, in the order the
// manifest lists them. Workflows and the alert, advisory and deployment reads are
// optional, and so is writing deployments, which only approves them.
var requiredAppPermissions = []requiredPermission{
	{"contents", "write", false, false},
	{"issues", "write", false, false},
	{"pull_requests", "write", false, false},
	{"repository_hooks", "write", false, false},
	{"actions", "write", false, false},
	{"workflows", "write", true, false},
	{"checks", "read", false, false},
	{"statuses", "read", false, false},
	{"administration", "read", false, false},
	{"vulnerability_alerts", "read", true, false},
	{"secret_scanning_alerts", "read", true, false},
	{"repository_advisories", "read", true, false},
	{"security_events", "read", true, false},
	// Warns before an organization's token expires (#8767). Organizations only.
	{"organization_personal_access_tokens", "read", true, false},
	{"deployments", "read", true, false},
	{"deployments", "write", true, true},
	// What is left of the included Actions use (#8764). Organizations only.
	{"organization_administration", "read", true, false},
	{"organization_plan", "read", true, false},
	// The same for a person's own account.
	{accountPlanPermission, "read", true, false},
	{"metadata", "read", false, false},
}

// missingAppPermissions lists each permission the app has less of than asked,
// with the level it has. It is never nil: no gap is an empty list.
func missingAppPermissions(granted map[string]string) []GitHubAppPermission {
	missing := []GitHubAppPermission{}

	for _, want := range requiredAppPermissions {
		have := granted[want.name]
		if permissionRank[have] >= permissionRank[want.level] || (want.upgrade && permissionRank[have] < permissionRank["read"]) {
			continue
		}

		if _, known := permissionRank[have]; !known {
			have = "none"
		}

		missing = append(missing, GitHubAppPermission{Name: want.name, Required: want.level, Granted: have, Optional: want.optional})
	}

	return missing
}

// accountPerson is GitHub's type of a person's account.
const accountPerson = "User"

// accountPlanPermission is the account permission "Plan". The person who
// linked their account grants it, never an installation.
const accountPlanPermission = "plan"

// acceptedPermissions is what an installation is taken to have accepted. No
// installation holds an account permission, and a person's account can't hold
// an organization one, so neither is left to accept.
func acceptedPermissions(grant InstallationGrant) map[string]string {
	person := grant.AccountType == accountPerson

	out := maps.Clone(grant.Permissions)
	if out == nil {
		out = map[string]string{}
	}
	for _, want := range requiredAppPermissions {
		if want.name == accountPlanPermission || person && strings.HasPrefix(want.name, "organization_") {
			out[want.name] = want.level
		}
	}

	return out
}

// checkSavedAppPermissions asks GitHub what the saved app is granted. Nil means
// it could not be checked.
func checkSavedAppPermissions(ctx context.Context, deps Deps, appID int64, privateKeyPEM string) []GitHubAppPermission {
	identity, ok := readSavedApp(ctx, deps, appID, privateKeyPEM)
	if !ok {
		return nil
	}

	return missingAppPermissions(identity.Permissions)
}

// readSavedApp asks GitHub who the saved app is, and says whether it answered.
func readSavedApp(ctx context.Context, deps Deps, appID int64, privateKeyPEM string) (GitHubAppIdentity, bool) {
	identity, err := askSavedApp(ctx, deps, appID, privateKeyPEM)

	return identity, err == nil
}

// askSavedApp is readSavedApp for a caller that needs to know why GitHub
// didn't say.
func askSavedApp(ctx context.Context, deps Deps, appID int64, privateKeyPEM string) (GitHubAppIdentity, error) {
	if deps.GitHubAppVerifier == nil {
		return GitHubAppIdentity{}, ErrGitHubAppUnreachable
	}

	ctx, cancel := context.WithTimeout(ctx, permissionCheckBound(deps.PermissionCheckTimeout))
	defer cancel()

	identity, err := deps.GitHubAppVerifier.Verify(ctx, appID, privateKeyPEM)
	if err != nil {
		if deps.appPermissionOutage.failed() {
			slog.Warn("github app: could not read the app's permissions", "error", err)
		}

		return GitHubAppIdentity{}, fmt.Errorf("asking GitHub about the saved app: %w", err)
	}

	deps.appPermissionOutage.recovered()

	return identity, nil
}

// checkInstallationPermissions lists each saved installation with what it has
// not accepted. A permission the App gained later is held by GitHub until an
// owner of the installation accepts it, so the App-wide list can be complete
// while one organization still lacks it. Nil MissingPermissions means that
// installation could not be checked.
func checkInstallationPermissions(ctx context.Context, deps Deps, appID int64, privateKeyPEM string) []GitHubAppInstallation {
	stored, err := deps.SettingsStore.Installations(ctx)
	if err != nil {
		slog.Warn("github app: could not read the saved installations", "error", err)

		return []GitHubAppInstallation{}
	}

	out := make([]GitHubAppInstallation, 0, len(stored))
	reader, canRead := deps.GitHubAppVerifier.(InstallationPermissionReader)

	// One bound for all the reads, so many installations on a slow GitHub
	// can't hold the page for the bound times their number.
	ctx, cancel := context.WithTimeout(ctx, permissionCheckBound(deps.PermissionCheckTimeout))
	defer cancel()

	for _, in := range stored {
		row := GitHubAppInstallation{ID: in.ID, AccountLogin: in.AccountLogin}

		if canRead {
			row.MissingPermissions, row.SettingsURL = readInstallationPermissions(ctx, deps, reader, appID, privateKeyPEM, in.ID)
		}

		out = append(out, row)
	}

	return out
}

func readInstallationPermissions(ctx context.Context, deps Deps, reader InstallationPermissionReader, appID int64, privateKeyPEM string, id int64) ([]GitHubAppPermission, string) {
	grant, err := reader.InstallationPermissions(ctx, appID, privateKeyPEM, id)
	if err != nil {
		if deps.appPermissionOutage.failed() {
			slog.Warn("github app: could not read an installation's permissions", "installation", id, "error", err)
		}

		return nil, ""
	}

	return missingAppPermissions(acceptedPermissions(grant)), grant.SettingsURL
}
