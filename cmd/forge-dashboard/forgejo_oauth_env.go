package main

import (
	"context"
	"fmt"
	"log/slog"
)

// ignoredForgejoOAuthEnv are the variables that gave the server a Forgejo OAuth
// client before #8465. Only the Client ID the owner names does now.
var ignoredForgejoOAuthEnv = []string{"FORGEJO_OAUTH_CLIENT_ID", "FORGEJO_OAUTH_CLIENT_SECRET"}

// warnIgnoredForgejoOAuthEnv says once at start which of them are still set.
func warnIgnoredForgejoOAuthEnv(getenv func(string) string) {
	warnIgnoredEnv(getenv, ignoredForgejoOAuthEnv,
		"Forgejo OAuth variables are no longer read; connect Forgejo under Settings and remove them")
}

type forgejoClientlessLinkDropper interface {
	DropForgejoLinkWithoutClient(ctx context.Context) (bool, error)
}

// dropServerClientForgejoLink removes a link made with the server's client. Its
// pair can't be refreshed without that client's secret, and with it gone the
// Settings page offers to link again.
func dropServerClientForgejoLink(ctx context.Context, store forgejoClientlessLinkDropper) error {
	dropped, err := store.DropForgejoLinkWithoutClient(ctx)
	if err != nil {
		return fmt.Errorf("remove the old Forgejo link: %w", err)
	}

	if dropped {
		slog.Warn("removed the Forgejo link made with the server's OAuth client; link your account again under Settings")
	}

	return nil
}
