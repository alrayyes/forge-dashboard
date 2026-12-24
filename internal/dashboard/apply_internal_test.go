package dashboard

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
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

	behind := repoRead{forge: ForgeGitHub, seq: 4, fullName: "o/a", behind: map[Forge]uint64{ForgeGitHub: 4}}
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

// pollOf is a CI poll numbered seq that found open and closed as given.
func pollOf(seq uint64, open []PullRequest, closed ...PullRequestRef) pollRead {
	return pollRead{forge: ForgeGitHub, seq: seq, result: PendingResult{Pulls: open, Closed: closed}}
}

func pull(repo string, number int, title string) PullRequest {
	return PullRequest{Forge: ForgeGitHub, Repo: repo, Number: number, Title: title}
}

func fullReadOf(seq uint64, prs ...PullRequest) fullRead {
	return fullRead{seq: seq, forges: []forgeRead{readOfAll(prs...)}}
}

func titles(prs []PullRequest) map[int]string {
	out := make(map[int]string, len(prs))
	for _, pr := range prs {
		out[pr.Number] = pr.Title
	}

	return out
}

// applyAll applies changes in order, all at applyNow.
func applyAll(b board, changes ...change) board {
	for _, c := range changes {
		b, _ = apply(b, c, applyNow)
	}

	return b
}

// The full read began at 2 and the poll at 3, so the poll's answers are newer
// for the two it asked about, and only for those (#5261).
func TestApply_AFullReadOlderThanAPollKeepsOnlyWhatThePollAnswered(t *testing.T) {
	t.Parallel()
	b := applyBoard()
	b.snap.PullRequests = append(b.snap.PullRequests, pull("o/a", 5, "old"))
	polled := applyAll(b, pollOf(3, []PullRequest{pull("o/a", 1, "polled")}, PullRequestRef{FullName: "o/b", Number: 2}))

	read := readOfAll(pull("o/a", 1, "read"), pull("o/b", 2, "read"), pull("o/a", 5, "read"), pull("o/a", 6, "new"))
	read.result.Issues = []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7}}
	want := map[int]string{1: "polled", 5: "read", 6: "new"}

	full := applyAll(polled, fullRead{seq: 2, forges: []forgeRead{read}})
	assert.Equal(t, want, titles(full.snap.PullRequests))
	assert.Equal(t, read.result.Issues, full.snap.Issues)

	late := applyAll(polled, lateRead{seq: 2, read: read})
	assert.Equal(t, want, titles(late.snap.PullRequests))
	assert.Equal(t, read.result.Issues, late.snap.Issues)
}

func TestApply_AFullReadNewerThanAPollReplacesItsAnswers(t *testing.T) {
	t.Parallel()

	after := applyAll(applyBoard(),
		pollOf(2, []PullRequest{pull("o/a", 1, "polled")}, PullRequestRef{FullName: "o/b", Number: 2}),
		fullReadOf(3, pull("o/a", 1, "read"), pull("o/b", 2, "read")))

	assert.Equal(t, map[int]string{1: "read", 2: "read"}, titles(after.snap.PullRequests))
}

// An answer about a pull request the board doesn't hold wrote nothing, so it
// must not take the row an older full read brings.
func TestApply_APollAnswerThatWroteNothingTakesNoRowFromAFullRead(t *testing.T) {
	t.Parallel()

	after := applyAll(applyBoard(),
		pollOf(3, []PullRequest{pull("o/a", 9, "polled")}),
		fullReadOf(2, pull("o/a", 9, "read")))

	assert.Equal(t, map[int]string{9: "read"}, titles(after.snap.PullRequests))
}

func TestApply_APollOlderThanAnotherPollLeavesWhatThatOneAnswered(t *testing.T) {
	t.Parallel()
	b := applyBoard()
	b.snap.PullRequests = append(b.snap.PullRequests, pull("o/a", 5, "old"))

	newer := applyAll(b, pollOf(4, []PullRequest{pull("o/a", 1, "newer")}))

	after := applyAll(newer, pollOf(3, []PullRequest{pull("o/a", 1, "older"), pull("o/a", 5, "older")}))
	assert.Equal(t, map[int]string{1: "newer", 2: "", 5: "older"}, titles(after.snap.PullRequests))

	later := applyAll(newer, pollOf(5, []PullRequest{pull("o/a", 1, "later")}))
	assert.Equal(t, "later", titles(later.snap.PullRequests)[1])

	closing := applyAll(newer, pollOf(3, nil, PullRequestRef{FullName: "o/a", Number: 1}))
	assert.Equal(t, map[int]string{1: "newer", 2: "", 5: "old"}, titles(closing.snap.PullRequests))
}

// A scoped read of one repo ends the poll answers there and nowhere else.
func TestApply_ARepoReadEndsThePollAnswersOfItsOwnRepo(t *testing.T) {
	t.Parallel()
	polled := applyAll(applyBoard(), pollOf(3, nil,
		PullRequestRef{FullName: "o/a", Number: 1}, PullRequestRef{FullName: "o/b", Number: 2}))

	// The scoped read began after the poll, the full read before both.
	after := applyAll(polled,
		repoRead{forge: ForgeGitHub, seq: 4, fullName: "o/b", pullRequests: []PullRequest{pull("o/b", 2, "scoped")}},
		fullReadOf(2, pull("o/a", 1, "read"), pull("o/b", 2, "read")))

	assert.Equal(t, map[int]string{2: "scoped"}, titles(after.snap.PullRequests))
}

func TestApply_PollAnswersAreForgottenOnceNoOlderReadCanLand(t *testing.T) {
	t.Parallel()
	polled := applyAll(applyBoard(), pollOf(3, []PullRequest{pull("o/a", 1, "polled")}))

	assert.Len(t, applyAll(polled, fullReadOf(2)).polled, 1, "a read older than the poll")
	assert.Len(t, applyAll(polled, fullRead{seq: 4, forges: []forgeRead{{
		forge: ForgeGitHub, asked: true, result: Result{Health: ForgeHealth{Forge: ForgeGitHub}},
	}}}).polled, 1, "a read that failed")
	assert.Empty(t, applyAll(polled, fullReadOf(4)).polled)
	assert.Len(t, polled.polled, 1, "the given board is left alone")
}

// The rows put back are ordered and stacked like any others.
func TestApply_AFullReadWithPollAnswersPutBackIsOrderedAndStackedAgain(t *testing.T) {
	t.Parallel()
	base := PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 1, HeadBranch: "base", BaseBranch: "main", UpdatedAt: applyNow}
	child := PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 5, HeadBranch: "child", BaseBranch: "base", UpdatedAt: applyNow.Add(-time.Hour)}
	b := applyBoard()
	b.snap.PullRequests = []PullRequest{base, child}

	moved := child
	moved.UpdatedAt = applyNow.Add(time.Hour)
	after := applyAll(b, pollOf(3, []PullRequest{moved}), fullReadOf(2, base, child))
	assert.Equal(t, []int{5, 1}, numbers(after.snap.PullRequests))

	closed := applyAll(b, pollOf(3, nil, PullRequestRef{FullName: "o/a", Number: 1}), fullReadOf(2, base, child))
	assert.Equal(t, []int{5}, numbers(closed.snap.PullRequests))
	assert.Nil(t, closed.snap.PullRequests[0].StackedOn)
}

// holdReads is one read of each kind that can end a removal hold, numbered seq
// and listing nothing.
func holdReads(seq uint64) map[string]change {
	return map[string]change{
		"full read":       fullRead{seq: seq, forges: []forgeRead{readOfAll()}},
		"late read":       lateRead{seq: seq, read: readOfAll()},
		"repository read": repoRead{forge: ForgeGitHub, seq: seq, fullName: "o/a"},
	}
}

func TestApply_OnlyAReadBegunAfterARemovalEndsItsHold(t *testing.T) {
	t.Parallel()
	removals := map[string]change{
		"action": removal{forge: ForgeGitHub, repo: "o/a", number: 1, seq: 3},
		"fact":   factArrived{fact: Fact{Kind: FactPullRequestMerged, Forge: ForgeGitHub, Repo: "o/a", Number: 1}, seq: 3},
	}
	for how, c := range removals {
		removed, _ := apply(applyBoard(), c, applyNow)
		for kind, begunBefore := range holdReads(3) {
			after, _ := apply(removed, begunBefore, applyNow)
			assert.Len(t, after.settled, 1, "%s, then a %s begun before it", how, kind)
		}
		for kind, begunAfter := range holdReads(4) {
			after, _ := apply(removed, begunAfter, applyNow)
			assert.Empty(t, after.settled, "%s, then a %s begun after it", how, kind)
		}
		for kind, begunBefore := range holdReads(3) {
			after, _ := apply(removed, begunBefore, applyNow.Add(removed.settleWindow+time.Second))
			assert.Empty(t, after.settled, "%s, then a %s once the window passed", how, kind)
		}
	}
}

// The window is the bound on a hold for a read begun since the removal, even
// while a read is left behind (#5294). Within the window that read keeps the
// hold even against a later read that no longer lists the pull request.
func TestApply_TheSettleWindowEndsAHoldWhileAReadIsStillBehind(t *testing.T) {
	t.Parallel()
	removed, _ := apply(applyBoard(), removal{forge: ForgeGitHub, repo: "o/a", number: 1, seq: 3}, applyNow)
	since := map[Forge]uint64{ForgeGitHub: 4}
	before := map[Forge]uint64{ForgeGitHub: 3}
	past := applyNow.Add(removed.settleWindow + time.Second)

	for kind, read := range holdReads(5) {
		inside, _ := apply(removed, read.whileBehind(since), applyNow.Add(removed.settleWindow))
		assert.Len(t, inside.settled, 1, "a %s inside the window", kind)

		after, _ := apply(removed, read.whileBehind(since), past)
		assert.Empty(t, after.settled, "a %s once the window passed", kind)

		owed, _ := apply(removed, read.whileBehind(before), past)
		assert.Len(t, owed.settled, 1, "a %s while a read begun before the removal is behind", kind)
	}

	for left, behind := range map[string]map[Forge]uint64{"since": since, "before": before} {
		stillListed, _ := apply(removed, repoRead{
			forge: ForgeGitHub, seq: 5, fullName: "o/a", behind: behind,
			pullRequests: []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 1}},
		}, past)
		assert.ElementsMatch(t, []int{1, 2}, numbers(stillListed.snap.PullRequests), "behind a read begun %s the removal", left)
	}
}

// After the window a read begun since the removal may list the pull request
// again, but one begun before it still may not: it was taken before the merge.
func TestApply_ALateReadBegunBeforeARemovalNeverBringsItBack(t *testing.T) {
	t.Parallel()
	removed, _ := apply(applyBoard(), removal{forge: ForgeGitHub, repo: "o/a", number: 1, seq: 3}, applyNow)
	behind := map[Forge]uint64{ForgeGitHub: 3}
	past := applyNow.Add(removed.settleWindow + time.Second)
	late := lateRead{seq: 3, read: readOfAll(
		PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 1},
		PullRequest{Forge: ForgeGitHub, Repo: "o/b", Number: 2},
	), behind: behind}

	alone, _ := apply(removed, late, past)
	assert.Equal(t, []int{2}, numbers(alone.snap.PullRequests))

	other, _ := apply(removed, repoRead{forge: ForgeGitHub, seq: 4, fullName: "o/b", behind: behind}, past)
	afterOther, _ := apply(other, late, past)
	assert.NotContains(t, numbers(afterOther.snap.PullRequests), 1)
}

type githubSource struct{ Source }

func (githubSource) Forge() Forge { return ForgeGitHub }

// apply tells a read begun before a removal from a later one by this number.
func TestAggregator_AReadLeftBehindIsNamedWithItsNumber(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{githubSource{}})
	f := &flight{seq: 7}
	f.behind.Store(true)
	agg.flights[0].Store(f)

	assert.Equal(t, map[Forge]uint64{ForgeGitHub: 7}, agg.behindForges())
}

// scopedBoard is applyBoard with a default branch row and an issue for o/b, and
// a scoped refresh of o/b numbered 2 behind them.
func scopedBoard() board {
	b := applyBoard()
	b.snap.Issues = append(b.snap.Issues, Issue{Forge: ForgeGitHub, Repo: "o/b", Number: 8})
	b.snap.MainBranches = []MainBranch{{Forge: ForgeGitHub, FullName: "o/b"}}
	b.scopedSeq[repoKey{ForgeGitHub, "o/b"}] = 2
	b.branchSeq[repoKey{ForgeGitHub, "o/b"}] = 2

	return b
}

func readOfA() forgeRead {
	r := readOfAll(pull("o/a", 1, "read"))
	r.result.Repos = r.result.Repos[:1]

	return r
}

func hasRepoB(b board) bool {
	return slices.ContainsFunc(b.snap.Repos, func(r Repo) bool { return r.FullName == "o/b" })
}

func rowsOfB(b board) int {
	n := len(slices.DeleteFunc(slices.Clone(b.snap.PullRequests), func(p PullRequest) bool { return p.Repo != "o/b" }))
	n += len(slices.DeleteFunc(slices.Clone(b.snap.Issues), func(i Issue) bool { return i.Repo != "o/b" }))

	return n + len(slices.DeleteFunc(slices.Clone(b.snap.MainBranches), func(m MainBranch) bool { return m.FullName != "o/b" }))
}

func TestApply_AFullReadThatNoLongerListsARepoLeavesNoRowOfItAfterAScopedRefresh(t *testing.T) {
	t.Parallel()

	for name, read := range map[string]change{
		"full": fullRead{seq: 1, forges: []forgeRead{readOfA()}},
		"late": lateRead{seq: 1, read: readOfA()},
	} {
		after := applyAll(scopedBoard(), read)

		assert.False(t, hasRepoB(after), name)
		assert.Zero(t, rowsOfB(after), name)
	}
}

func TestApply_AFullReadThatNoLongerListsARepoLeavesNoPolledRowOfIt(t *testing.T) {
	t.Parallel()

	b := applyBoard()
	polled := applyAll(b, pollOf(6, []PullRequest{pull("o/b", 2, "polled")}))

	after := applyAll(polled, fullRead{seq: 5, forges: []forgeRead{readOfA()}})

	assert.Equal(t, map[int]string{1: "read"}, titles(after.snap.PullRequests))
}

func TestApply_AFullReadThatCouldNotReachTheForgeKeepsTheRepoAndItsRows(t *testing.T) {
	t.Parallel()

	down := forgeRead{forge: ForgeGitHub, asked: true, result: Result{Health: ForgeHealth{Forge: ForgeGitHub, ErrorKind: ForgeErrorUnreachable}}}

	after := applyAll(scopedBoard(), fullRead{seq: 1, forges: []forgeRead{down}})

	assert.True(t, hasRepoB(after))
	assert.Equal(t, 3, rowsOfB(after))
}

// No good read came before, so a failed first read carries nothing over and
// lists no repo; that says nothing of whether they are gone.
func TestApply_AFirstFullReadThatFailedDropsNoScopedRow(t *testing.T) {
	t.Parallel()

	b := scopedBoard()
	b.lastGood = map[Forge]time.Time{}
	down := forgeRead{forge: ForgeGitHub, asked: true, result: Result{Health: ForgeHealth{Forge: ForgeGitHub, ErrorKind: ForgeErrorUnreachable}}}

	after := applyAll(b, fullRead{seq: 1, forges: []forgeRead{down}})

	assert.Equal(t, 3, rowsOfB(after))
}

func TestApply_AFullReadThatCouldNotReadARepoKeepsItsRows(t *testing.T) {
	t.Parallel()

	read := readOfAll()
	read.result.FailedRepos = []FailedRepo{{FullName: "o/b", PullRequests: true, Issues: true, MainBranch: true}}

	after := applyAll(scopedBoard(), fullRead{seq: 1, forges: []forgeRead{read}})

	assert.True(t, hasRepoB(after))
	assert.Equal(t, 3, rowsOfB(after))
}

func TestApply_AListedRepoKeepsItsNewerScopedRows(t *testing.T) {
	t.Parallel()

	b := scopedBoard()
	b.snap.PullRequests = []PullRequest{pull("o/b", 2, "scoped")}

	after := applyAll(b, fullReadOf(1, pull("o/b", 2, "read")))

	assert.Equal(t, map[int]string{2: "scoped"}, titles(after.snap.PullRequests))
	assert.Len(t, after.snap.Issues, 1)
	assert.Len(t, after.snap.MainBranches, 1)
}

func TestApply_AScopedRefreshOlderThanTheFullReadChangesNothingForAGoneRepo(t *testing.T) {
	t.Parallel()

	b := scopedBoard()
	b.scopedSeq[repoKey{ForgeGitHub, "o/b"}] = 1
	b.branchSeq[repoKey{ForgeGitHub, "o/b"}] = 1

	after := applyAll(b, fullRead{seq: 2, forges: []forgeRead{readOfA()}})

	assert.Zero(t, rowsOfB(after))
}

func TestApply_ARepoTrackedAgainShowsItsRowsFromTheNextFullRead(t *testing.T) {
	t.Parallel()

	after := applyAll(scopedBoard(),
		fullRead{seq: 1, forges: []forgeRead{readOfA()}},
		fullReadOf(3, pull("o/b", 2, "again")))

	assert.True(t, hasRepoB(after))
	assert.Equal(t, map[int]string{2: "again"}, titles(after.snap.PullRequests))
}

// Its repos are not known yet, so a scoped refresh of one of them is not of a
// repo the read dropped.
func TestApply_AForgeStillBeingReadForTheFirstTimeDropsNoScopedRow(t *testing.T) {
	t.Parallel()

	b := scopedBoard()
	b.snap.Forges = nil
	b.snap.Repos = nil
	b.lastGood = map[Forge]time.Time{}

	after := applyAll(b, fullRead{seq: 1, forges: []forgeRead{{forge: ForgeGitHub, waiting: true}}})

	assert.Equal(t, 3, rowsOfB(after))
}

func TestApply_AForgeHeldAfterAnUpstreamBlipKeepsTheRowsOfARepoThatIsNotListed(t *testing.T) {
	t.Parallel()

	blip := forgeRead{forge: ForgeGitHub, asked: true, result: Result{Health: ForgeHealth{Forge: ForgeGitHub, ErrorKind: ForgeErrorUpstream}}}
	b := scopedBoard()
	b.snap.Repos = b.snap.Repos[:1]

	after := applyAll(b, fullRead{seq: 1, forges: []forgeRead{blip}})

	assert.Equal(t, 3, rowsOfB(after))
}

func TestApply_AForgeHeldBackOnItsBudgetKeepsTheRowsOfARepoThatIsNotListed(t *testing.T) {
	t.Parallel()

	held := readOfA()
	held.asked = false

	after := applyAll(scopedBoard(), fullRead{seq: 1, forges: []forgeRead{held}})

	assert.Equal(t, 3, rowsOfB(after))
}

// A read begun before the removal that is still running keeps the hold past the
// window, whatever kind it is, and the hold goes once none is left.
func TestApply_AnOpenReadBegunBeforeARemovalKeepsTheHoldPastTheWindow(t *testing.T) {
	t.Parallel()
	removed, _ := apply(applyBoard(), removal{forge: ForgeGitHub, repo: "o/a", number: 1, seq: 3}, applyNow)
	past := applyNow.Add(removed.settleWindow + time.Second)

	for kind, read := range holdReads(5) {
		owed, _ := apply(removed, read.whileOpen(map[Forge]uint64{ForgeGitHub: 3}), past)
		assert.Len(t, owed.settled, 1, "a %s while a read begun before the removal is open", kind)

		since, _ := apply(removed, read.whileOpen(map[Forge]uint64{ForgeGitHub: 4}), past)
		assert.Empty(t, since.settled, "a %s while only a read begun since is open", kind)

		none, _ := apply(removed, read.whileOpen(nil), past)
		assert.Empty(t, none.settled, "a %s with no read open", kind)
	}
}

// Every read is registered from its start to its landing, with the forges it
// covers, and a pass covers them all.
func TestOpenReads_NameTheOldestReadPerForge(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{githubSource{}})

	assert.Empty(t, agg.openReads.oldest(agg.forges()))
	agg.openReads.begin(4, "")
	agg.openReads.begin(3, ForgeGitHub)
	assert.Equal(t, map[Forge]uint64{ForgeGitHub: 3}, agg.openReads.oldest(agg.forges()))
	agg.openReads.end(3, ForgeGitHub)
	assert.Equal(t, map[Forge]uint64{ForgeGitHub: 4}, agg.openReads.oldest(agg.forges()))
	agg.openReads.end(4, "")
	assert.Empty(t, agg.openReads.oldest(agg.forges()))
}

// Only a read begun before the removal blocks its early release: a newer one
// that is open, a CI poll say, says nothing about what the forge listed before.
func TestApply_ANewerOpenReadDoesNotBlockTheEndOfAHold(t *testing.T) {
	t.Parallel()
	removed, _ := apply(applyBoard(), removal{forge: ForgeGitHub, repo: "o/a", number: 1, seq: 3}, applyNow)

	for kind, read := range holdReads(5) {
		newer, _ := apply(removed, read.whileOpen(map[Forge]uint64{ForgeGitHub: 6}), applyNow)
		assert.Empty(t, newer.settled, "a %s while a newer read is open", kind)

		older, _ := apply(removed, read.whileOpen(map[Forge]uint64{ForgeGitHub: 3}), applyNow)
		assert.Len(t, older.settled, 1, "a %s while an older read is open", kind)
	}
}

// A read is open from the number it takes, so a removal that follows never gets
// a number at or above one that no open read holds.
func TestAggregator_ABeganReadIsOpenUnderItsNumber(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{githubSource{}})

	seq := agg.beginRead(ForgeGitHub)

	assert.Equal(t, seq, agg.currentSeq())
	assert.Equal(t, map[Forge]uint64{ForgeGitHub: seq}, agg.openReads.oldest(agg.forges()))
}

func leftBehind(agg *Aggregator, seq uint64) *flight {
	f := &flight{i: 0, seq: seq, cancel: func() {}, reads: &agg.openReads, forge: ForgeGitHub}
	f.stopWaiting(true)

	return f
}

// The read a pass left behind is open until its outcome is folded in, or
// dropped because the run ended.
func TestAggregator_AReadLeftBehindIsOpenUntilItsOutcomeIsFolded(t *testing.T) {
	t.Parallel()

	t.Run("folded", func(t *testing.T) {
		t.Parallel()
		agg := NewAggregator([]Source{githubSource{}})
		f := leftBehind(agg, 7)
		require.Equal(t, map[Forge]uint64{ForgeGitHub: 7}, agg.openReads.oldest(agg.forges()))

		agg.foldLate(t.Context(), f, sourceResult{})
		assert.Empty(t, agg.openReads.oldest(agg.forges()))
	})

	t.Run("dropped", func(t *testing.T) {
		t.Parallel()
		agg := NewAggregator([]Source{githubSource{}})
		f := leftBehind(agg, 7)
		ctx, cancel := context.WithCancel(t.Context())
		cancel()

		_, _, _, ok := agg.foldLate(ctx, f, sourceResult{})
		assert.False(t, ok)
		assert.Empty(t, agg.openReads.oldest(agg.forges()))
	})
}

// A new pass can replace the source's flight before the late read is applied.
// The read is still open then, though behindForges no longer names it.
func TestAggregator_AReplacedFlightsLateReadStillKeepsTheHold(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{githubSource{}})
	f := leftBehind(agg, 7)
	agg.flights[0].Store(&flight{i: 0, seq: 9})

	assert.Empty(t, agg.behindForges())
	assert.Equal(t, map[Forge]uint64{ForgeGitHub: 7}, agg.openReads.oldest(agg.forges()))

	removed, _ := apply(applyBoard(), removal{forge: ForgeGitHub, repo: "o/a", number: 1, seq: 8}, applyNow)
	past := applyNow.Add(removed.settleWindow + time.Second)
	kept, _ := apply(removed, lateRead{seq: 9, read: readOfAll(), open: agg.openReads.oldest(agg.forges())}, past)
	assert.Len(t, kept.settled, 1)

	agg.foldLate(t.Context(), f, sourceResult{})
	assert.Empty(t, agg.openReads.oldest(agg.forges()))
}

func stackRow(n int, base, head string) PullRequest {
	return PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: n, BaseBranch: base, HeadBranch: head}
}

func TestApply_AMergedStackMemberStaysCountedAfterTheChildrenRetarget(t *testing.T) {
	t.Parallel()
	b := applyBoard()
	b.snap.PullRequests = []PullRequest{stackRow(1, "main", "a"), stackRow(2, "a", "b"), stackRow(3, "b", "c")}
	StackHistory{}.Annotate(b.snap.PullRequests)

	b, _ = apply(b, removal{forge: ForgeGitHub, repo: "o/a", number: 1, merged: true}, applyNow)
	b, _ = apply(b, repoRead{
		forge: ForgeGitHub, seq: 1, fullName: "o/a", branchOK: true,
		pullRequests: []PullRequest{stackRow(2, "main", "b"), stackRow(3, "b", "c")},
	}, applyNow)

	var got *StackPosition
	for _, pr := range b.snap.PullRequests {
		if pr.Number == 3 {
			got = pr.Stack
		}
	}
	require.NotNil(t, got)
	assert.Equal(t, [2]int{1, 3}, [2]int{got.Merged, got.Total})
}

func TestApply_AClosedStackMemberIsNotCountedAsMerged(t *testing.T) {
	t.Parallel()
	b := applyBoard()
	b.snap.PullRequests = []PullRequest{stackRow(1, "main", "a"), stackRow(2, "a", "b"), stackRow(3, "b", "c")}
	StackHistory{}.Annotate(b.snap.PullRequests)

	b, _ = apply(b, removal{forge: ForgeGitHub, repo: "o/a", number: 1}, applyNow)
	b, _ = apply(b, repoRead{
		forge: ForgeGitHub, seq: 1, fullName: "o/a", branchOK: true,
		pullRequests: []PullRequest{stackRow(2, "main", "b"), stackRow(3, "b", "c")},
	}, applyNow)

	for _, pr := range b.snap.PullRequests {
		if pr.Number == 3 {
			require.NotNil(t, pr.Stack)
			assert.Zero(t, pr.Stack.Merged)
		}
	}
}

// stackAfterBottomLeaves is the stack of the top pull request once the bottom
// one has gone by fact and the children have moved to the base.
func stackAfterBottomLeaves(t *testing.T, kind FactKind) *StackPosition {
	t.Helper()
	b := applyBoard()
	b.snap.PullRequests = []PullRequest{stackRow(1, "main", "a"), stackRow(2, "a", "b"), stackRow(3, "b", "c")}
	b.stacks = b.stacks.Annotate(b.snap.PullRequests)

	b, _ = apply(b, factArrived{fact: Fact{Kind: kind, Forge: ForgeGitHub, Repo: "o/a", Number: 1}, seq: 1}, applyNow)
	b, _ = apply(b, repoRead{
		forge: ForgeGitHub, seq: 2, fullName: "o/a", branchOK: true,
		pullRequests: []PullRequest{stackRow(2, "main", "b"), stackRow(3, "b", "c")},
	}, applyNow)

	for _, pr := range b.snap.PullRequests {
		if pr.Number == 3 {
			return pr.Stack
		}
	}
	t.Fatal("pull request 3 is gone")

	return nil
}

func TestApply_AMergedFactCountsInTheStackAndAClosedOneDoesNot(t *testing.T) {
	t.Parallel()

	merged := stackAfterBottomLeaves(t, FactPullRequestMerged)
	closed := stackAfterBottomLeaves(t, FactPullRequestClosed)

	require.NotNil(t, merged)
	require.NotNil(t, closed)
	assert.Equal(t, [2]int{1, 3}, [2]int{merged.Merged, merged.Total})
	assert.Zero(t, closed.Merged)
}

func TestApply_ARemovalOfTheSamePullRequestTwiceCountsOnce(t *testing.T) {
	t.Parallel()
	b := applyBoard()
	b.snap.PullRequests = []PullRequest{stackRow(1, "main", "a"), stackRow(2, "a", "b"), stackRow(3, "b", "c")}
	b.stacks = b.stacks.Annotate(b.snap.PullRequests)
	merge := removal{forge: ForgeGitHub, repo: "o/a", number: 1, merged: true}

	b, _ = apply(b, merge, applyNow)
	b.snap.PullRequests = []PullRequest{stackRow(1, "main", "a"), stackRow(2, "a", "b"), stackRow(3, "b", "c")}
	b.stacks = b.stacks.Annotate(b.snap.PullRequests)
	b, _ = apply(b, merge, applyNow)
	b, _ = apply(b, repoRead{
		forge: ForgeGitHub, seq: 1, fullName: "o/a", branchOK: true,
		pullRequests: []PullRequest{stackRow(2, "main", "b"), stackRow(3, "b", "c")},
	}, applyNow)

	for _, pr := range b.snap.PullRequests {
		if pr.Number == 3 {
			assert.Equal(t, 1, pr.Stack.Merged)
		}
	}
}

func TestApply_AFullReadKeepsTheMergedCountOfRowsAPollKeepsOnTheBoard(t *testing.T) {
	t.Parallel()
	b := applyBoard()
	b.snap.PullRequests = []PullRequest{stackRow(1, "main", "a"), stackRow(2, "a", "b"), stackRow(3, "b", "c")}
	b.stacks = b.stacks.Annotate(b.snap.PullRequests)
	b, _ = apply(b, removal{forge: ForgeGitHub, repo: "o/a", number: 1, merged: true}, applyNow)
	b.snap.PullRequests = []PullRequest{stackRow(2, "main", "b"), stackRow(3, "b", "c")}
	for _, n := range []int{2, 3} {
		b.polled[pullRequestKey(ForgeGitHub, "o/a", n)] = pollAnswer{repo: repoKey{ForgeGitHub, "o/a"}, seq: 99}
	}

	b, _ = apply(b, fullRead{seq: 5, forges: []forgeRead{readOfAll()}}, applyNow)

	for _, pr := range b.snap.PullRequests {
		if pr.Number == 3 {
			require.NotNil(t, pr.Stack)
			assert.Equal(t, 1, pr.Stack.Merged)
		}
	}
	assert.False(t, b.stacks.Empty(), "what is remembered survives the read")
}
