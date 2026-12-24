package oauth

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"time"
)

// Account is who a forge says a token belongs to. ID is the forge's immutable
// number for the account; a login can be renamed and reused, so it identifies
// nothing for long.
type Account struct {
	ID    int64
	Login string
	// AvatarURL is where the account's picture is, "" when the forge names none.
	AvatarURL string
}

// accountRecorder is what the backfill needs of the token store.
type accountRecorder interface {
	LinkedAccount(ctx context.Context, forge string) (instance string, accountID int64, err error)
	LinkedAvatar(ctx context.Context, forge string) (string, error)
	RecordOAuthAccount(ctx context.Context, forge, instance string, accountID int64, avatarURL string) error
}

// recorded reports whether forge's link to instance lacks nothing a backfill
// could add, or isn't one to add to.
func recorded(ctx context.Context, store accountRecorder, forge, instance string) bool {
	linkedTo, id, err := store.LinkedAccount(ctx, forge)
	if err != nil || strings.TrimSuffix(linkedTo, "/") != strings.TrimSuffix(instance, "/") {
		return true
	}

	avatar, err := store.LinkedAvatar(ctx, forge)

	return err != nil || (id != 0 && avatar != "")
}

// backfillAccount gives a link made before account ids (#6648) or picture
// addresses (#8448) were recorded what it lacks, read once with the token the
// link already holds. It costs one request until it succeeds. A failure is
// logged and dropped: the link works without them. current is asked again just
// before the write, so a link replaced meanwhile is never given the old
// account's.
func backfillAccount(
	ctx context.Context, store accountRecorder, forge, instance string,
	read func(context.Context) (Account, error), current func() bool,
) {
	if recorded(ctx, store, forge, instance) {
		return
	}

	who, err := read(ctx)
	if err != nil || who.ID == 0 {
		// The error names no token: readAccount keeps it out of every message.
		slog.Warn("oauth: could not record the linked account", "forge", forge, "error", err)

		return
	}

	if !current() {
		return
	}

	if err := store.RecordOAuthAccount(ctx, forge, instance, who.ID, who.AvatarURL); err != nil {
		slog.Warn("oauth: could not record the linked account", "forge", forge, "error", err)
	}
}

// fillRetry is how long a connection waits before it asks its forge again for
// what a link lacks.
const fillRetry = 5 * time.Minute

// fillGate lets one backfill run at a time, and no sooner than fillRetry after
// the last one started.
type fillGate struct {
	mu      sync.Mutex
	running bool
	last    time.Time
}

// enter reports whether a backfill may start at now. Call leave when it ends.
func (g *fillGate) enter(now time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()

	if g.running || (!g.last.IsZero() && now.Sub(g.last) < fillRetry) {
		return false
	}

	g.running, g.last = true, now

	return true
}

func (g *fillGate) leave() {
	g.mu.Lock()
	defer g.mu.Unlock()

	g.running = false
}
