package api

import (
	"context"
	"log/slog"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// allowanceWatchEvery is how often the billing is read for the low-allowance
// notification. GitHub's report lags by hours, so more often says no more.
const allowanceWatchEvery = 6 * time.Hour

// checkAllowance notifies of an account with less than a fifth of its included
// Actions use left, once a calendar month (UTC). An account already told of
// this month isn't read again. A figure that isn't known says nothing.
func (w *WaitingWatch) checkAllowance(ctx context.Context, prefs push.Preferences, listening bool) {
	now := time.Now
	if w.deps.ManifestNow != nil {
		now = w.deps.ManifestNow
	}
	at := now().UTC()
	if !listening || !prefs.ActionsAllowanceLow || w.deps.ActionsBilling == nil || at.Before(w.allowanceNext) {
		return
	}

	// Until GitHub has been read, no repository is known to be public, and the
	// figure would say less is left than there is.
	warmUpAggregator(ctx, w.deps)
	w.deps.Service.WaitFirstRefresh(ctx, w.deps.firstLoadWait())
	github, read := githubRead(w.deps.Service.Get())
	if !read {
		return
	}

	month := at.Format("2006-01")
	told, err := w.deps.SettingsStore.AllowancesTold(ctx, month)
	if err != nil {
		slog.WarnContext(ctx, "allowance watch: could not read what was told", "error", err)

		return
	}
	w.allowanceNext = at.Add(allowanceWatchEvery)

	allowance, err := resolveActionsAllowanceExcept(ctx, w.deps, unaskedAccounts(told, github))
	if err != nil {
		slog.WarnContext(ctx, "allowance watch: could not read the allowance", "error", err)

		return
	}
	for _, a := range allowance.Accounts {
		if a.RemainingUSD == nil || a.IncludedUSD == nil || *a.RemainingUSD*5 >= *a.IncludedUSD {
			continue
		}
		fresh, err := w.deps.SettingsStore.ClaimAllowanceNotice(ctx, a.Account, allowance.Month)
		if err != nil {
			slog.WarnContext(ctx, "allowance watch: could not claim a notice", "error", err)

			continue
		}
		if fresh {
			sendCtx, cancel := context.WithTimeout(ctx, waitingSendLimit)
			w.deps.Push.ActionsAllowanceLow(sendCtx, a.Account)
			cancel()
		}
	}
}

// unaskedAccounts picks the installations the watch doesn't ask about: the ones
// already told of this month, and the failed ones, whose repositories are
// missing from the board.
func unaskedAccounts(told map[string]bool, github dashboard.ForgeHealth) func(settings.Installation) bool {
	return func(in settings.Installation) bool {
		return told[allowanceAccountName(in)] || slices.ContainsFunc(github.FailedInstallations,
			func(f dashboard.FailedInstallation) bool { return f.InstallationID == in.ID })
	}
}

// githubRead is GitHub's health in snap, and whether it answered for the
// repositories snap holds: not down, not saved from before a restart, and not
// with its first read still out.
func githubRead(snap dashboard.Snapshot) (dashboard.ForgeHealth, bool) {
	for _, f := range snap.Forges {
		if f.Forge == dashboard.ForgeGitHub {
			return f, f.Reachable && !f.Starting && !f.NeverRead()
		}
	}

	return dashboard.ForgeHealth{}, false
}
