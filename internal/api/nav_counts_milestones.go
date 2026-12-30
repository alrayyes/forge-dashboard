package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// milestonesSeen reads the stored milestones once, so it costs a forge nothing,
// and answers two things about the ones the Milestones page lists.
//
// open is how many are open. It is nil when there is no number to give: the
// store can't be read, or none is known while some repository is still unread,
// where a zero would be a guess.
//
// list is a fingerprint of what the list says, for the stream to compare. It is
// empty when the store can't be read, which says nothing about the list. So is a
// nil ignored, which loadBoardSettings leaves when that setting can't be read:
// read as nothing ignored, it would look like a change.
func milestonesSeen(ctx context.Context, deps Deps, snap dashboard.Snapshot, ignored map[string]settings.IgnoreScope) (open *issueCount, list string) {
	stored, err := deps.SettingsStore.Milestones(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load milestones for dashboard response", degradedMilestones, err)

		return nil, ""
	}
	reads, err := deps.SettingsStore.MilestoneReads(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load milestone reads for dashboard response", degradedMilestones, err)

		return nil, ""
	}

	shown := shownRepos(snap, ignored)
	listed := []listedMilestone{}
	count := issueCount{}
	for _, m := range stored {
		if !shown(m.Forge, m.Repo) {
			continue
		}
		listed = append(listed, listMilestoneOf(m))
		if m.State == dashboard.MilestoneOpen {
			count.Total++
		}
	}
	filling := milestonesFilling(snap, reads, shown)
	if ignored != nil {
		list = milestoneFingerprint(listed, milestoneForges(snap, reads, shown), filling)
	}
	if count.Total == 0 && filling {
		return nil, list
	}

	return &count, list
}

// milestoneFingerprint is what the list says: its milestones, which forges can
// be read, and whether some milestones are still to come. When each was last
// read is left out, so a read that found nothing new changes nothing.
func milestoneFingerprint(listed []listedMilestone, forges []milestoneForge, filling bool) string {
	for i := range forges {
		forges[i].LastReadAt = nil
	}
	data, _ := json.Marshal(milestonesReply{Milestones: listed, Forges: forges, Filling: filling})
	sum := sha256.Sum256(data)

	return hex.EncodeToString(sum[:])
}
