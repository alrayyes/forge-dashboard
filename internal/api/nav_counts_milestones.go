package api

import (
	"context"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// openMilestoneCount counts the open milestones the Milestones page lists, from
// the stored ones, so it costs a forge nothing. It is nil when there is no
// number to give: the store can't be read, or none is known while some
// repository is still unread, where a zero would be a guess.
func openMilestoneCount(ctx context.Context, deps Deps, snap dashboard.Snapshot, ignored map[string]settings.IgnoreScope) *issueCount {
	stored, err := deps.SettingsStore.Milestones(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load milestones for dashboard response", degradedMilestones, err)

		return nil
	}
	reads, err := deps.SettingsStore.MilestoneReads(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load milestone reads for dashboard response", degradedMilestones, err)

		return nil
	}

	shown := shownRepos(snap, ignored)
	count := issueCount{}
	for _, m := range stored {
		if m.State == dashboard.MilestoneOpen && shown(m.Forge, m.Repo) {
			count.Total++
		}
	}
	if count.Total == 0 && milestonesFilling(snap, reads, shown) {
		return nil
	}

	return &count
}
