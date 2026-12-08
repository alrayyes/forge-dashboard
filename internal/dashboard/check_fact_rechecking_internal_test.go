package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func recheckBoard() board {
	b := applyBoard()
	b.snap.PullRequests = []PullRequest{
		{Forge: ForgeGitHub, Repo: "o/a", Number: 1, HeadSHA: "abc1234", CI: CISuccess, Checks: CheckCounts{Passed: 2}},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 5, HeadSHA: "def5678"},
	}

	return b
}

func checkReported(trusted bool) factArrived {
	return factArrived{
		fact:    Fact{Kind: FactCheck, Forge: ForgeGitHub, Repo: "o/a", Commit: "abc1234def"},
		seq:     10,
		trusted: trusted,
	}
}

func rechecking(b board) []int {
	var out []int
	for _, pr := range b.snap.PullRequests {
		if pr.Rechecking {
			out = append(out, pr.Number)
		}
	}

	return out
}

func TestApply_ATrustedCheckFactMarksTheRowsOfItsCommitAndFetchesThem(t *testing.T) {
	t.Parallel()
	before := recheckBoard()

	after, eff := apply(before, checkReported(true), applyNow)

	assert.Equal(t, []int{1}, rechecking(after))
	assert.Equal(t, []Item{{ItemPullRequest, "o/a", 1}}, eff.fetch)
	assert.True(t, eff.wrote)
	// What the row says is not guessed from the fact.
	assert.Equal(t, CISuccess, after.snap.PullRequests[0].CI)
	assert.Equal(t, CheckCounts{Passed: 2}, after.snap.PullRequests[0].Checks)
	assert.Empty(t, rechecking(before), "the board given is left alone")
}

func TestApply_AnUntrustedCheckFactMarksNothing(t *testing.T) {
	t.Parallel()

	after, eff := apply(recheckBoard(), checkReported(false), applyNow)

	assert.Empty(t, rechecking(after))
	assert.False(t, eff.wrote)
}

func TestApply_ATrustedCheckFactForAnUnknownCommitMarksNothing(t *testing.T) {
	t.Parallel()
	c := checkReported(true)
	c.fact.Commit = "fffffff"

	after, _ := apply(recheckBoard(), c, applyNow)

	assert.Empty(t, rechecking(after))
}

func recheckPoll(seq uint64, prs ...PullRequest) pollRead {
	return pollRead{forge: ForgeGitHub, seq: seq, result: PendingResult{Pulls: prs}}
}

func TestApply_TheMarkEndsWithAReadBegunAfterTheFactAndNotBefore(t *testing.T) {
	t.Parallel()
	marked, _ := apply(recheckBoard(), checkReported(true), applyNow)
	row := PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 1, HeadSHA: "abc1234"}

	older, _ := apply(marked, recheckPoll(9, row), applyNow.Add(time.Second))
	require.Equal(t, []int{1}, rechecking(older), "a read begun before the fact still leaves the row doubtful")

	newer, _ := apply(older, recheckPoll(11, row), applyNow.Add(2*time.Second))
	assert.Empty(t, rechecking(newer))
	assert.Empty(t, newer.rechecking)
}

func TestApply_TheMarkEndsAfterFiveMinutesWhateverIsRead(t *testing.T) {
	t.Parallel()
	marked, _ := apply(recheckBoard(), checkReported(true), applyNow)

	later, _ := apply(marked, checkReported(false), applyNow.Add(recheckLife))

	assert.Empty(t, rechecking(later))
}

func TestApply_AMarkedRowThatLeavesTheBoardLeavesNoMark(t *testing.T) {
	t.Parallel()
	marked, _ := apply(recheckBoard(), checkReported(true), applyNow)

	gone, _ := apply(marked, removal{forge: ForgeGitHub, repo: "o/a", number: 1, seq: 11}, applyNow.Add(time.Second))

	assert.Empty(t, gone.rechecking)
}

func TestAggregator_DeliveredMarksARowOnlyOnceTheRecordTrustsTheForge(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	agg.board = recheckBoard()
	change := RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{checkReported(true).fact}}

	agg.Delivered(change)
	assert.Empty(t, rechecking(agg.board), "no evidence yet: as before")

	agg.comparisons.counts = map[comparisonKey]FactComparisonCount{{ForgeGitHub, FactCheck}: {Agreed: trustedAgreements}}
	agg.Delivered(change)
	assert.Equal(t, []int{1}, rechecking(agg.board))
}

func TestApply_AFurtherFactRenewsTheSeqAndKeepsTheFirstTime(t *testing.T) {
	t.Parallel()
	row := PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 1, HeadSHA: "abc1234"}
	marked, _ := apply(recheckBoard(), checkReported(true), applyNow)

	again := checkReported(true)
	again.seq = 12
	twice, eff := apply(marked, again, applyNow.Add(4*time.Minute))

	require.Len(t, twice.rechecking, 1, "one mark however many facts arrive")
	assert.Equal(t, []Item{{ItemPullRequest, "o/a", 1}}, eff.fetch, "and it is fetched again")
	key := pullRequestKey(ForgeGitHub, "o/a", 1)
	assert.Equal(t, uint64(12), twice.rechecking[key].seq)
	assert.Equal(t, applyNow, twice.rechecking[key].at, "five minutes is from the first fact")

	// A read begun before the second fact does not answer it.
	early, _ := apply(twice, recheckPoll(11, row), applyNow.Add(4*time.Minute+time.Second))
	assert.Equal(t, []int{1}, rechecking(early))

	// The cap holds whatever arrives in between.
	capped, _ := apply(twice, checkReported(false), applyNow.Add(recheckLife))
	assert.Empty(t, rechecking(capped))
}

func TestApply_AReadBegunAfterTheLatestFactEndsTheMark(t *testing.T) {
	t.Parallel()
	row := PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 1, HeadSHA: "abc1234"}
	marked, _ := apply(recheckBoard(), checkReported(true), applyNow)
	again := checkReported(true)
	again.seq = 12
	twice, _ := apply(marked, again, applyNow.Add(time.Minute))

	done, _ := apply(twice, recheckPoll(13, row), applyNow.Add(2*time.Minute))

	assert.Empty(t, rechecking(done))
	assert.Empty(t, done.rechecking)
}

func TestApply_RowsAreNotCopiedWhenNoFlagChanges(t *testing.T) {
	t.Parallel()
	marked, _ := apply(recheckBoard(), checkReported(true), applyNow)

	next, _ := apply(marked, checkReported(false), applyNow.Add(time.Second))

	require.Equal(t, []int{1}, rechecking(next))
	assert.Same(t, &marked.snap.PullRequests[0], &next.snap.PullRequests[0])
}

func stackedRecheckBoard() board {
	b := applyBoard()
	row := func(n int, base, head, sha string) PullRequest {
		return PullRequest{
			Forge: ForgeGitHub, Repo: "o/a", Number: n, BaseBranch: base, HeadBranch: head,
			HeadSHA: sha, CI: CISuccess, Checks: CheckCounts{Passed: 1},
		}
	}
	b.snap.PullRequests = []PullRequest{row(1, "main", "a", "abc1234"), row(2, "a", "b", "def5678")}
	b.stacks = b.stacks.Annotate(b.snap.PullRequests)

	return b
}

func stackChecks(b board) map[int]*CheckCounts {
	out := map[int]*CheckCounts{}
	for _, pr := range b.snap.PullRequests {
		out[pr.Number] = pr.Stack.Checks
	}

	return out
}

func TestApply_ARecheckingMemberTakesTheStacksCountsOffEveryMember(t *testing.T) {
	t.Parallel()
	before := stackedRecheckBoard()
	require.NotNil(t, stackChecks(before)[2], "reliable to begin with")

	after, _ := apply(before, checkReported(true), applyNow)

	assert.Equal(t, map[int]*CheckCounts{1: nil, 2: nil}, stackChecks(after))
}

func TestApply_TheStacksCountsReturnWhenTheRecheckExpires(t *testing.T) {
	t.Parallel()
	marked, _ := apply(stackedRecheckBoard(), checkReported(true), applyNow)
	require.Nil(t, stackChecks(marked)[2])

	after, _ := apply(marked, removal{forge: ForgeGitHub, repo: "o/z", number: 99}, applyNow.Add(recheckLife))

	assert.NotNil(t, stackChecks(after)[1])
	assert.NotNil(t, stackChecks(after)[2])
}
