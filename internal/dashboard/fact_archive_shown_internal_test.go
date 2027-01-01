package dashboard

import (
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// holdsA says whether b still has any row of GitHub's o/a.
func holdsA(b board) bool {
	of := func(forge Forge, repo string) bool { return forge == ForgeGitHub && repo == "o/a" }

	return slices.ContainsFunc(b.snap.Repos, func(r Repo) bool { return of(r.Forge, r.FullName) }) ||
		slices.ContainsFunc(b.snap.PullRequests, func(p PullRequest) bool { return of(p.Forge, p.Repo) }) ||
		slices.ContainsFunc(b.snap.Issues, func(i Issue) bool { return of(i.Forge, i.Repo) }) ||
		slices.ContainsFunc(b.snap.MainBranches, func(m MainBranch) bool { return of(m.Forge, m.FullName) })
}

// archivedA is factBoard after a proven archive of o/a.
func archivedA(t *testing.T) board {
	t.Helper()
	b, eff := apply(factBoard(), factArrived{fact: fact(FactArchived), seq: 5, trusted: true}, applyNow)
	assert.True(t, eff.wrote)
	assert.Empty(t, eff.fetch, "there is nothing to read")

	return b
}

func TestApply_AProvenArchiveTakesTheRepositoryOff(t *testing.T) {
	b := archivedA(t)

	assert.False(t, holdsA(b))
	assert.Len(t, b.snap.Repos, 1, "the other repository stays")
}

func TestApply_AReadBegunBeforeAProvenArchiveDoesNotBringTheRepositoryBack(t *testing.T) {
	b, _ := apply(archivedA(t), completeRead(5, nil), applyNow)

	assert.False(t, holdsA(b))
}

// Such a read may still list it however late it lands.
func TestApply_AReadBegunBeforeAProvenArchiveIsHeldPastTheSettleWindow(t *testing.T) {
	start := archivedA(t)

	b, _ := apply(start, completeRead(4, nil), applyNow.Add(start.settleWindow+time.Second))

	assert.False(t, holdsA(b))
}

func TestApply_AProvenArchiveStampsTheBoard(t *testing.T) {
	assert.Equal(t, applyNow.UTC(), archivedA(t).snap.GeneratedAt)
}

// With nothing listed there is nothing to take off, and a hold would keep a
// repository the board hasn't met yet from ever showing.
func TestApply_AProvenArchiveOfAnUnlistedRepositoryHoldsNothing(t *testing.T) {
	f := fact(FactArchived)
	f.Repo = "o/unlisted"

	b, _ := apply(factBoard(), factArrived{fact: f, seq: 5, trusted: true}, applyNow)

	assert.Empty(t, b.deleted)
}

// The forge can go on listing it for a moment, so a read decides only once the
// settle window has passed.
func TestApply_ALaterReadThatStillListsAnArchivedRepositoryDecides(t *testing.T) {
	start := archivedA(t)

	within, eff := apply(start, completeRead(6, nil), applyNow)
	assert.False(t, holdsA(within))
	assert.True(t, eff.compared[0].Differs, "and the record hears of it")

	after, _ := apply(start, completeRead(6, nil), applyNow.Add(start.settleWindow+time.Second))
	assert.True(t, holdsA(after))
}

func TestApply_AnUnarchiveEndsTheHoldAndIsRead(t *testing.T) {
	b, eff := apply(archivedA(t), factArrived{fact: fact(FactUnarchived), seq: 6}, applyNow)
	assert.NotEmpty(t, eff.fetch)

	b, _ = apply(b, completeRead(7, nil), applyNow)

	assert.True(t, holdsA(b))
}

// A repository the forge says is deleted stays off whatever arrives after.
func TestApply_AnUnarchiveLeavesADeletedRepositoryOff(t *testing.T) {
	b, _ := apply(factBoard(), repoDeleted{key: repoKey{ForgeGitHub, "o/a"}, seq: 5}, applyNow)
	b, _ = apply(b, factArrived{fact: fact(FactUnarchived), seq: 6}, applyNow)
	b, _ = apply(b, completeRead(7, nil), applyNow)

	assert.False(t, holdsA(b))
}

func TestDelivered_AnArchiveIsAppliedOnlyOnItsForgesProvenRecord(t *testing.T) {
	proven := FactComparisonCount{Agreed: trustedAgreements}
	archive := RepoChange{
		Forge: ForgeGitHub, Repo: "o/a", DefaultBranch: "main", Relisted: true,
		Facts: []Fact{fact(FactRepository), fact(FactArchived)},
	}
	for name, tc := range map[string]struct {
		forge   Forge
		count   FactComparisonCount
		applied bool
	}{
		"proven":                  {ForgeGitHub, proven, true},
		"never compared":          {ForgeGitHub, FactComparisonCount{}, false},
		"too few":                 {ForgeGitHub, FactComparisonCount{Agreed: trustedAgreements - 1}, false},
		"differed once":           {ForgeGitHub, FactComparisonCount{Agreed: 500, Differed: 1}, false},
		"proven on another forge": {ForgeForgejo, proven, false},
	} {
		t.Run(name, func(t *testing.T) {
			agg := NewAggregator(nil)
			agg.board = factBoard()
			agg.comparisons.counts = map[comparisonKey]FactComparisonCount{{tc.forge, FactArchived}: tc.count}

			fetch := agg.Delivered(archive)

			assert.Equal(t, !tc.applied, fetch)
			assert.Equal(t, !tc.applied, holdsA(agg.board))
			if tc.applied {
				assert.False(t, agg.Delivered(archive), "a redelivery reads nothing either")
			}
		})
	}
}
