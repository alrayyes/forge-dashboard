package api

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
)

// noticeSlack is how long before the last check a cause may be and still be
// new: the forge's clock differs from ours, its list can lag an event, and a
// read is shared for a minute.
const noticeSlack = 5 * time.Minute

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

	at := w.deps.NoticeReads.Now()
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

	if err := w.tellNotices(ctx, res.Notifications, at); err != nil {
		slog.WarnContext(ctx, "waiting watch: could not tell the forge notifications", "error", err)
	}
}

// tellNotices sends what of notices, read at at, is new. The account's first
// read is only remembered. Later, being unread isn't enough: a thread turns
// unread again for any comment, and its line then names the old cause. So the
// cause has to be from after the last check. A mention edited into an older
// comment or description keeps the old time, and isn't told.
func (w *WaitingWatch) tellNotices(ctx context.Context, notices []dashboard.ForgeNotice, at time.Time) error {
	creds, err := loadSettings(ctx, w.deps.SettingsStore)
	if err != nil {
		return err
	}
	account := creds.ForgejoURL + " " + creds.ForgejoAccount
	last, watched, err := w.deps.SettingsStore.ForgeNoticesCheckedAt(ctx, account)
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
		if fresh && watched && !n.Hidden && n.At.After(last.Add(-noticeSlack)) {
			sendCtx, cancel := context.WithTimeout(ctx, waitingSendLimit)
			w.deps.Push.Noticed(sendCtx, n)
			cancel()
		}
	}

	if err := w.deps.SettingsStore.SetForgeNoticesCheckedAt(ctx, account, at); err != nil {
		return fmt.Errorf("notices: %w", err)
	}

	return nil
}

func (w *WaitingWatch) stopNotices(ctx context.Context) {
	if err := w.deps.SettingsStore.StopWatchingForgeNotices(ctx); err != nil {
		slog.WarnContext(ctx, "waiting watch: could not stop watching forge notifications", "error", err)
	}
}
