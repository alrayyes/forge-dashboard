package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// apply takes plain values only: no forge, store or clock stands behind these.

var applyNow = time.Date(2026, 5, 4, 12, 0, 0, 0, time.UTC)

func applyBoard() board {
	b := newBoard()
	b.snap = newEmptySnapshot()
	b.snap.GeneratedAt = applyNow.Add(-time.Hour)
	b.snap.Forges = []ForgeHealth{{Forge: ForgeGitHub, Reachable: true}}
	b.snap.Repos = []Repo{{Forge: ForgeGitHub, FullName: "o/a"}, {Forge: ForgeGitHub, FullName: "o/b"}}
	b.snap.PullRequests = []PullRequest{
		{Forge: ForgeGitHub, Repo: "o/a", Number: 1},
		{Forge: ForgeGitHub, Repo: "o/b", Number: 2},
	}
	b.snap.Issues = []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 3}}
	b.lastGood[ForgeGitHub] = b.snap.GeneratedAt

	return b
}

func numbers(prs []PullRequest) []int {
	out := make([]int, 0, len(prs))
	for _, pr := range prs {
		out = append(out, pr.Number)
	}

	return out
}

func readOfAll(prs ...PullRequest) forgeRead {
	return forgeRead{forge: ForgeGitHub, asked: true, result: Result{
		Health:       ForgeHealth{Forge: ForgeGitHub, Reachable: true},
		Repos:        []Repo{{Forge: ForgeGitHub, FullName: "o/a"}, {Forge: ForgeGitHub, FullName: "o/b"}},
		PullRequests: prs,
	}}
}

func TestApply_AFullReadReplacesWhatItReadAndLeavesTheGivenBoardAlone(t *testing.T) {
	t.Parallel()
	before := applyBoard()

	after, eff := apply(before, fullRead{seq: 5, forges: []forgeRead{
		readOfAll(PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 4}),
	}}, applyNow)

	assert.True(t, eff.wrote)
	assert.Equal(t, []int{4}, numbers(after.snap.PullRequests))
	assert.Empty(t, after.snap.Issues)
	assert.Equal(t, applyNow, after.snap.GeneratedAt)
	assert.Equal(t, uint64(5), after.fullSeq[ForgeGitHub])
	assert.Equal(t, applyNow, after.lastGood[ForgeGitHub])
	assert.Equal(t, []int{1, 2}, numbers(before.snap.PullRequests))
	assert.Equal(t, applyNow.Add(-time.Hour), before.lastGood[ForgeGitHub])
	assert.Zero(t, before.fullSeq[ForgeGitHub])
}

func TestApply_AFailedFullReadKeepsTheRowsAndSaysSince(t *testing.T) {
	t.Parallel()
	before := applyBoard()

	after, _ := apply(before, fullRead{seq: 5, forges: []forgeRead{{
		forge: ForgeGitHub, asked: true,
		result: Result{Health: ForgeHealth{Forge: ForgeGitHub, ErrorKind: ForgeErrorUnreachable}},
	}}}, applyNow)

	assert.ElementsMatch(t, []int{1, 2}, numbers(after.snap.PullRequests))
	assert.Equal(t, before.snap.GeneratedAt, *after.snap.Forges[0].StaleSince)
	assert.Equal(t, 1, after.failStreak[ForgeGitHub])
}

func TestApply_ARepoReadRemovesOnlyInsideThatRepo(t *testing.T) {
	t.Parallel()

	after, eff := apply(applyBoard(), repoRead{forge: ForgeGitHub, seq: 2, fullName: "o/a", branchOK: true}, applyNow)

	assert.True(t, eff.wrote)
	assert.Equal(t, []int{2}, numbers(after.snap.PullRequests))
	assert.Empty(t, after.snap.Issues)
	assert.Equal(t, uint64(2), after.scopedSeq[repoKey{ForgeGitHub, "o/a"}])
}

func TestApply_ARepoReadOlderThanAFullReadChangesNothing(t *testing.T) {
	t.Parallel()
	b := applyBoard()
	b.fullSeq[ForgeGitHub] = 3

	after, eff := apply(b, repoRead{forge: ForgeGitHub, seq: 2, fullName: "o/a"}, applyNow)

	assert.False(t, eff.wrote)
	assert.Equal(t, []string{"o/a"}, eff.overtaken)
	assert.Equal(t, b.snap, after.snap)
}

func TestApply_APollReplacesWhatItReadAndLeavesTheRest(t *testing.T) {
	t.Parallel()
	b := applyBoard()
	b.snap.PullRequests = append(b.snap.PullRequests, PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 5})

	after, _ := apply(b, pollRead{forge: ForgeGitHub, seq: 2, result: PendingResult{
		Pulls:  []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Title: "fresh"}},
		Closed: []PullRequestRef{{FullName: "o/b", Number: 2}},
	}}, applyNow)

	assert.ElementsMatch(t, []int{1, 5}, numbers(after.snap.PullRequests))
	assert.Len(t, after.snap.Issues, 1)
}

func TestApply_ARemovedPullRequestStaysGoneUntilAReadThatListsItsRepoDropsIt(t *testing.T) {
	t.Parallel()
	listing := repoRead{forge: ForgeGitHub, seq: 2, fullName: "o/a", pullRequests: []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 1}}}

	removed, _ := apply(applyBoard(), removal{forge: ForgeGitHub, repo: "o/a", number: 1}, applyNow)
	assert.Equal(t, []int{2}, numbers(removed.snap.PullRequests))

	stillListed, _ := apply(removed, listing, applyNow)
	assert.Equal(t, []int{2}, numbers(stillListed.snap.PullRequests))
	assert.Len(t, stillListed.settled, 1)

	polled, _ := apply(removed, pollRead{forge: ForgeGitHub, seq: 3, result: PendingResult{
		Closed: []PullRequestRef{{FullName: "o/a", Number: 1}},
	}}, applyNow)
	assert.Len(t, polled.settled, 1, "a poll lists nothing, so it drops no hold")

	behind := repoRead{forge: ForgeGitHub, seq: 4, fullName: "o/a", behind: map[Forge]bool{ForgeGitHub: true}}
	waiting, _ := apply(removed, behind, applyNow)
	assert.Len(t, waiting.settled, 1, "a read of the forge is still behind")

	unlisted, _ := apply(removed, repoRead{forge: ForgeGitHub, seq: 4, fullName: "o/a"}, applyNow)
	assert.Empty(t, unlisted.settled)

	late, _ := apply(removed, listing, applyNow.Add(removed.settleWindow+time.Second))
	assert.ElementsMatch(t, []int{1, 2}, numbers(late.snap.PullRequests))
	assert.Empty(t, late.settled)

	reopened, _ := apply(removed, reopening{forge: ForgeGitHub, repo: "o/a", number: 1}, applyNow)
	assert.Empty(t, reopened.settled)
}
