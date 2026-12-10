package oauth

import (
	"context"
	"log/slog"
	"strings"
)

// Account is who a forge says a token belongs to. ID is the forge's immutable
// number for the account; a login can be renamed and reused, so it identifies
// nothing for long.
type Account struct {
	ID    int64
	Login string
}

// accountRecorder is what the backfill needs of the token store.
type accountRecorder interface {
	LinkedAccount(ctx context.Context, forge string) (instance string, accountID int64, err error)
	RecordOAuthAccountID(ctx context.Context, forge, instance string, accountID int64) error
}

// backfillAccountID gives a link made before account ids were recorded its id,
// read once with the token the link already holds (#6648). It runs after a
// refresh, when a fresh token is at hand, and costs one request until it
// succeeds. A failure is logged and dropped: the link works without an id, it
// only can't be used to sign in yet. current is asked again just before the
// write, so a link replaced meanwhile is never given the old account's id.
func backfillAccountID(
	ctx context.Context, store accountRecorder, forge, instance string,
	read func(context.Context) (Account, error), current func() bool,
) {
	linkedTo, id, err := store.LinkedAccount(ctx, forge)
	if err != nil || id != 0 || strings.TrimSuffix(linkedTo, "/") != strings.TrimSuffix(instance, "/") {
		return
	}

	who, err := read(ctx)
	if err != nil || who.ID == 0 {
		// The error names no token: readAccount keeps it out of every message.
		slog.Warn("oauth: could not record the linked account's id", "forge", forge, "error", err)

		return
	}

	if !current() {
		return
	}

	if err := store.RecordOAuthAccountID(ctx, forge, instance, who.ID); err != nil {
		slog.Warn("oauth: could not record the linked account's id", "forge", forge, "error", err)
	}
}
