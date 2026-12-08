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

func mainRecheckBoard() board {
	b := recheckBoard()
	b.snap.MainBranches = []MainBranch{mainRecheckRow()}

	return b
}

func mainRecheckRow() MainBranch {
	return MainBranch{
		Forge: ForgeGitHub, FullName: "o/a", Branch: "main", Status: MainBranchPassed,
		Commit: &MainBranchCommit{SHA: "9999999"}, Checks: CheckCounts{Passed: 3},
	}
}

func mainCheckReported(trusted bool) factArrived {
	c := checkReported(trusted)
	c.fact.Commit = "9999999abc"

	return c
}

func TestApply_ATrustedCheckFactMarksTheMainBranchOfItsCommit(t *testing.T) {
	t.Parallel()
	before := mainRecheckBoard()

	after, eff := apply(before, mainCheckReported(true), applyNow)

	assert.True(t, after.snap.MainBranches[0].Rechecking)
	assert.True(t, eff.wrote)
	assert.Equal(t, []Item{{Kind: ItemMainBranch, Repo: "o/a"}}, eff.fetch)
	assert.Equal(t, MainBranchPassed, after.snap.MainBranches[0].Status)
	assert.Equal(t, CheckCounts{Passed: 3}, after.snap.MainBranches[0].Checks)
	assert.False(t, before.snap.MainBranches[0].Rechecking, "the board given is left alone")
}

func TestApply_AnUntrustedCheckFactLeavesTheMainBranchUnmarked(t *testing.T) {
	t.Parallel()

	after, eff := apply(mainRecheckBoard(), mainCheckReported(false), applyNow)

	assert.False(t, after.snap.MainBranches[0].Rechecking)
	assert.False(t, eff.wrote)
}

func TestApply_TheMainBranchMarkEndsOnlyWithAReadOfTheRowBegunAfterTheFact(t *testing.T) {
	t.Parallel()
	marked, _ := apply(mainRecheckBoard(), mainCheckReported(true), applyNow)
	read := func(seq uint64) branchRead {
		return branchRead{forge: ForgeGitHub, seq: seq, fullName: "o/a", branch: mainRecheckRow()}
	}

	polled, _ := apply(marked, recheckPoll(11, marked.snap.PullRequests[0]), applyNow.Add(time.Second))
	assert.True(t, polled.snap.MainBranches[0].Rechecking, "a poll reads no branch")

	older, _ := apply(polled, read(9), applyNow.Add(2*time.Second))
	assert.True(t, older.snap.MainBranches[0].Rechecking)

	newer, _ := apply(older, read(11), applyNow.Add(3*time.Second))
	assert.False(t, newer.snap.MainBranches[0].Rechecking)
	assert.Empty(t, newer.rechecking)
}

func TestApply_TheMainBranchMarkExpires(t *testing.T) {
	t.Parallel()
	marked, _ := apply(mainRecheckBoard(), mainCheckReported(true), applyNow)

	later, _ := apply(marked, checkReported(false), applyNow.Add(recheckLife))

	assert.False(t, later.snap.MainBranches[0].Rechecking)
	assert.Empty(t, later.rechecking)
}

// bothMarked is a board whose pull request 1 and main branch of o/a a trusted
// check fact has marked.
func bothMarked() board {
	b, _ := apply(mainRecheckBoard(), checkReported(true), applyNow)
	b, _ = apply(b, mainCheckReported(true), applyNow)

	return b
}

// recheckRead is a full pass that lists the rows of o/a as they were. change
// takes out what a pass did not read; apply carries the stored rows over.
func recheckRead(change func(*Result)) forgeRead {
	r := readOfAll(mainRecheckBoard().snap.PullRequests...)
	r.result.MainBranches = []MainBranch{mainRecheckRow()}
	if change != nil {
		change(&r.result)
	}

	return r
}

// skipRepo is a pass that skipped o/a as unchanged.
func skipRepo(r *Result) {
	r.PullRequests, r.MainBranches = nil, nil
	r.Unchanged = []string{"o/a"}
}

func recheckFull(seq uint64, change func(*Result)) fullRead {
	return fullRead{seq: seq, forges: []forgeRead{recheckRead(change)}}
}

func assertMarks(t *testing.T, b board, prs []int, branch bool) {
	t.Helper()
	require.Len(t, b.snap.MainBranches, 1)
	assert.Equal(t, prs, rechecking(b), "pull requests")
	assert.Equal(t, branch, b.snap.MainBranches[0].Rechecking, "main branch")
}

func TestApply_AFullReadThatReadTheRepositoryEndsBothMarks(t *testing.T) {
	t.Parallel()

	after, _ := apply(bothMarked(), recheckFull(11, nil), applyNow.Add(time.Second))

	assertMarks(t, after, nil, false)
	assert.Empty(t, after.rechecking)
}

func TestApply_AFullReadThatCouldNotReadTheBranchKeepsItsMark(t *testing.T) {
	t.Parallel()
	failed := func(r *Result) {
		r.MainBranches = nil
		r.FailedRepos = []FailedRepo{{FullName: "o/a", MainBranch: true}}
	}

	after, _ := apply(bothMarked(), recheckFull(11, failed), applyNow.Add(time.Second))

	require.Len(t, after.snap.MainBranches, 1)
	assert.True(t, after.snap.MainBranches[0].Rechecking)
}

func TestApply_AFullReadThatSkippedTheRepositoryKeepsItsMarks(t *testing.T) {
	t.Parallel()
	after, _ := apply(bothMarked(), recheckFull(11, skipRepo), applyNow.Add(time.Second))
	assertMarks(t, after, []int{1}, true)

	// A later apply of anything else must not end them either.
	after, _ = apply(after, checkReported(false), applyNow.Add(2*time.Second))
	assertMarks(t, after, []int{1}, true)

	read, _ := apply(after, recheckFull(12, nil), applyNow.Add(3*time.Second))
	assertMarks(t, read, nil, false)
}

func TestApply_ALateReadThatSkippedTheRepositoryKeepsItsMarks(t *testing.T) {
	t.Parallel()
	late := lateRead{seq: 11, read: recheckRead(skipRepo)}

	after, _ := apply(bothMarked(), late, applyNow.Add(time.Second))

	assertMarks(t, after, []int{1}, true)
}

func TestRestorableStamp_ARecheckingMainBranchIsReadAgain(t *testing.T) {
	t.Parallel()
	finished := applyNow
	row := mainRecheckRow()
	row.FinishedAt = &finished
	require.True(t, mainBranchSettled(row, applyNow))

	row.Rechecking = true

	assert.False(t, mainBranchSettled(row, applyNow))
}
