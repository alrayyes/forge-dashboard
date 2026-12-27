package api

import (
	"context"
	"log/slog"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// checkAccessTokens notifies of an organization's access token that is about
// to expire, once per token and expiry date. One already expired when first
// seen says nothing. The reads are a few times a day, as TokenReads keeps them.
func (w *WaitingWatch) checkAccessTokens(ctx context.Context, prefs push.Preferences, listening bool) {
	if !listening || !prefs.AccessTokenExpiring {
		return
	}
	tokens, read, err := readExpiringAccessTokens(ctx, w.deps)
	if err == nil {
		err = markListed(ctx, w.deps, settings.HiddenExpiringToken, dashboard.ForgeGitHub, read, tokens, accessTokenHiding)
	}
	if err != nil {
		slog.WarnContext(ctx, "access token watch: could not read the tokens", "error", err)

		return
	}
	for _, t := range tokens {
		if t.Expired {
			continue
		}
		fresh, err := w.deps.SettingsStore.ClaimAccessTokenNotice(ctx, t.Org, t.HideID)
		if err != nil {
			slog.WarnContext(ctx, "access token watch: could not claim a notice", "error", err)

			continue
		}
		if fresh && !t.Hidden {
			sendCtx, cancel := context.WithTimeout(ctx, waitingSendLimit)
			w.deps.Push.AccessTokenExpiring(sendCtx, t.Org, t.HideID)
			cancel()
		}
	}
}
