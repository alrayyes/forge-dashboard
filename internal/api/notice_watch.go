package api

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
)

// checkNotices notifies of a new mention or assignment among the unread
// Forgejo notifications. A review request is told by its own kind. What was
// told is kept in the database, so a restart repeats nothing and still tells
// what arrived while it was down.
func (w *WaitingWatch) checkNotices(ctx context.Context, prefs push.Preferences, listening bool) {
	if !listening || !prefs.MentionedOrAssigned {
		w.stopNotices(ctx)

		return
	}
	// Taken before the read: with no repositories yet, a read lists nothing and
	// would pass for a first one.
	snap, _ := followedSnapshot(ctx, w.deps)
	loaded := slices.ContainsFunc(snap.Repos, func(r dashboard.Repo) bool { return r.Forge == dashboard.ForgeForgejo })

	res, serr := readForgeNotifications(ctx, w.deps)
	switch {
	case serr != nil:
		return
	case res.Forgejo == noticesOff:
		w.stopNotices(ctx)

		return
	case res.Forgejo != noticesOn || !loaded:
		return
	}

	if err := w.tellNotices(ctx, res.Notifications); err != nil {
		slog.WarnContext(ctx, "waiting watch: could not tell the forge notifications", "error", err)
	}
}

// tellNotices sends what of notices is new. The account's first read is only
// remembered.
func (w *WaitingWatch) tellNotices(ctx context.Context, notices []dashboard.ForgeNotice) error {
	creds, err := loadSettings(ctx, w.deps.SettingsStore)
	if err != nil {
		return err
	}
	account := creds.ForgejoURL + " " + creds.ForgejoAccount
	watched, err := w.deps.SettingsStore.ForgeNoticesWatched(ctx, account)
	if err != nil {
		return fmt.Errorf("notices: %w", err)
	}

	for _, n := range notices {
		if n.Kind == dashboard.NoticeReviewRequest {
			continue
		}
		// What follows "@" changes with every change to a long thread.
		cause, _, _ := strings.Cut(n.HideID, "@")

		fresh, err := w.deps.SettingsStore.ClaimForgeNotice(ctx, fmt.Sprintf("%s %s#%d %s", account, n.Repo, n.Number, cause))
		if err != nil {
			return fmt.Errorf("notices: %w", err)
		}
		if fresh && watched && !n.Hidden {
			sendCtx, cancel := context.WithTimeout(ctx, waitingSendLimit)
			w.deps.Push.Noticed(sendCtx, n)
			cancel()
		}
	}

	if err := w.deps.SettingsStore.SetForgeNoticesWatched(ctx, account); err != nil {
		return fmt.Errorf("notices: %w", err)
	}

	return nil
}

func (w *WaitingWatch) stopNotices(ctx context.Context) {
	if err := w.deps.SettingsStore.StopWatchingForgeNotices(ctx); err != nil {
		slog.WarnContext(ctx, "waiting watch: could not stop watching forge notifications", "error", err)
	}
}
