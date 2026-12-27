package api

import (
	"context"
	"fmt"
	"log/slog"
	"slices"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// NewNudge makes the channel a webhook delivery wakes the watch through. One
// pending wake-up stands for any number of deliveries.
func NewNudge() chan struct{} { return make(chan struct{}, 1) }

// nudgeReports wakes the watch for a delivery about a private vulnerability
// report. It never blocks, and a nil channel is nobody listening.
func nudgeReports(delivered chan<- struct{}, change *dashboard.RepoChange) {
	if change == nil || !slices.ContainsFunc(change.Facts, func(f dashboard.Fact) bool {
		return f.Kind == dashboard.FactVulnerabilityReport
	}) {
		return
	}
	select {
	case delivered <- struct{}{}:
	default:
	}
}

// checkReports notifies of a new private vulnerability report. What was told is
// kept in the database, so a restart repeats nothing and still tells what
// arrived while it was down. A repository's first answer is only remembered.
func (w *WaitingWatch) checkReports(ctx context.Context, prefs push.Preferences, listening bool) {
	if !listening || !prefs.VulnerabilityReported {
		w.keepReports(ctx, nil)

		return
	}
	// With no repositories yet there is nothing to tell a followed one from.
	snap, _ := followedSnapshot(ctx, w.deps)
	if !slices.ContainsFunc(snap.Repos, func(r dashboard.Repo) bool { return r.Forge == dashboard.ForgeGitHub }) {
		return
	}
	followed, serr := followedRepos[dashboard.VulnerabilityReportReader](ctx, w.deps, dashboard.ForgeGitHub)
	if serr != nil {
		return
	}
	w.keepReports(ctx, followed)
	reports, read, serr := readFollowedReports(ctx, w.deps)
	if serr != nil {
		return
	}
	if err := w.tellReports(ctx, reports, read); err != nil {
		slog.WarnContext(ctx, "waiting watch: could not tell the vulnerability reports", "error", err)
	}
}

// tellReports sends what of reports is new, for the repositories that answered.
// Another repository's reports, kept from an earlier read, wait until it does.
// A hidden report is claimed too, so showing it again stays quiet.
func (w *WaitingWatch) tellReports(ctx context.Context, reports []dashboard.VulnerabilityReport, read []string) error {
	store := w.deps.SettingsStore
	watched, err := store.WatchedVulnerabilityReportRepos(ctx)
	if err != nil {
		return fmt.Errorf("reports: %w", err)
	}
	hides, err := loadHides(ctx, w.deps)
	if err != nil {
		return fmt.Errorf("reports: %w", err)
	}

	for _, r := range reports {
		if !slices.Contains(read, r.Repo) {
			continue
		}
		fresh, err := store.ClaimVulnerabilityReport(ctx, r.Repo, r.ID)
		if err != nil {
			return fmt.Errorf("reports: %w", err)
		}
		_, hidden := hides[settings.HiddenItem{
			Kind: settings.HiddenVulnerabilityReport, Forge: string(r.Forge), FullName: r.Repo, ID: r.ID,
		}]
		if fresh && watched[r.Repo] && !hidden {
			sendCtx, cancel := context.WithTimeout(ctx, waitingSendLimit)
			w.deps.Push.VulnerabilityReported(sendCtx, r.Forge, r.Repo, r.ID)
			cancel()
		}
	}

	for _, repo := range read {
		if err := store.WatchVulnerabilityReportRepo(ctx, repo); err != nil {
			return fmt.Errorf("reports: %w", err)
		}
	}

	return nil
}

func (w *WaitingWatch) keepReports(ctx context.Context, repos []string) {
	if err := w.deps.SettingsStore.KeepWatchingVulnerabilityReports(ctx, repos); err != nil {
		slog.WarnContext(ctx, "waiting watch: could not stop watching vulnerability reports", "error", err)
	}
}
