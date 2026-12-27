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
	keep := followed
	// Either read of the board may be the one the followed list came from.
	if partlyRead(snap, dashboard.ForgeGitHub) || partlyRead(w.deps.Service.Get(), dashboard.ForgeGitHub) {
		keep = w.alsoWatchedReportRepos(ctx, followed)
	}
	w.keepReports(ctx, keep)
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

// partlyRead reports whether forge did not fully answer, so a repository
// missing from snap may still be followed.
func partlyRead(snap dashboard.Snapshot, forge dashboard.Forge) bool {
	return slices.ContainsFunc(snap.Forges, func(h dashboard.ForgeHealth) bool {
		return h.Forge == forge && (!h.Reachable || h.Starting || len(h.FailedInstallations) > 0)
	})
}

// alsoWatchedReportRepos is followed and every watched repository not ignored.
func (w *WaitingWatch) alsoWatchedReportRepos(ctx context.Context, followed []string) []string {
	watched, err := w.deps.SettingsStore.WatchedVulnerabilityReportRepos(ctx)
	if err != nil {
		slog.WarnContext(ctx, "waiting watch: could not read the watched vulnerability reports", "error", err)

		return followed
	}
	ignored := loadBoardSettings(ctx, w.deps).ignored
	keep := slices.Clone(followed)
	for repo := range watched {
		if !ignored[settings.WebhookDeliveryKey(string(dashboard.ForgeGitHub), repo)].PRs {
			keep = append(keep, repo)
		}
	}

	return keep
}

func (w *WaitingWatch) keepReports(ctx context.Context, repos []string) {
	if err := w.deps.SettingsStore.KeepWatchingVulnerabilityReports(ctx, repos); err != nil {
		slog.WarnContext(ctx, "waiting watch: could not stop watching vulnerability reports", "error", err)
	}
}
