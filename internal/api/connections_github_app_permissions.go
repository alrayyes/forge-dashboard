package api

import (
	"context"
	"log/slog"
	"time"
)

// appPermissionCheckTimeout bounds the read of the app's permissions, so a slow
// GitHub makes them unchecked instead of holding the page.
const appPermissionCheckTimeout = 5 * time.Second

type requiredPermission struct {
	name     string
	level    string
	optional bool
}

// requiredAppPermissions are what the board asks of an app, in the order the
// manifest lists them. Workflows and Dependabot alerts are optional.
var requiredAppPermissions = []requiredPermission{
	{"contents", "write", false},
	{"issues", "write", false},
	{"pull_requests", "write", false},
	{"repository_hooks", "write", false},
	{"actions", "write", false},
	{"workflows", "write", true},
	{"checks", "read", false},
	{"statuses", "read", false},
	{"administration", "read", false},
	{"vulnerability_alerts", "read", true},
	{"metadata", "read", false},
}

// missingAppPermissions lists each permission the app has less of than asked,
// with the level it has. It is never nil: no gap is an empty list.
func missingAppPermissions(granted map[string]string) []GitHubAppPermission {
	missing := []GitHubAppPermission{}

	for _, want := range requiredAppPermissions {
		have := granted[want.name]
		if have == "write" || (have == "read" && want.level == "read") {
			continue
		}

		if have != "read" {
			have = "none"
		}

		missing = append(missing, GitHubAppPermission{Name: want.name, Required: want.level, Granted: have, Optional: want.optional})
	}

	return missing
}

// checkSavedAppPermissions asks GitHub what the saved app is granted. Nil means
// it could not be checked.
func checkSavedAppPermissions(ctx context.Context, deps Deps, appID int64, privateKeyPEM string) []GitHubAppPermission {
	if deps.GitHubAppVerifier == nil {
		return nil
	}

	ctx, cancel := context.WithTimeout(ctx, appPermissionCheckTimeout)
	defer cancel()

	identity, err := deps.GitHubAppVerifier.Verify(ctx, appID, privateKeyPEM)
	if err != nil {
		slog.Warn("github app: could not read the app's permissions", "error", err)

		return nil
	}

	return missingAppPermissions(identity.Permissions)
}
