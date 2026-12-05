package dashboard

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// push is a push of o/a's branch to tip, from previous.
func push(branch, tip, previous string) Fact {
	f := fact(FactPush)
	f.Branch, f.Commit, f.Previous = branch, tip, previous

	return f
}

// pushed is a board that took a push to "feature" after read 5 began. The tip
// is the one pull request #1 already shows.
func pushed(t *testing.T, f Fact) board {
	t.Helper()
	b, _ := apply(factBoard(), factArrived{fact: f, seq: 5}, applyNow)

	return b
}

func TestApply_APushDoesNotChangeWhatItFetches(t *testing.T) {
	with, _ := apply(factBoard(), factArrived{fact: push("feature", factSHA, "")}, applyNow)
	_, bare := apply(factBoard(), factArrived{fact: push("feature", "", "")}, applyNow)
	_, stated := apply(factBoard(), factArrived{fact: push("feature", factSHA, "")}, applyNow)

	assert.Equal(t, bare.fetch, stated.fetch)
	assert.False(t, stated.wrote)
	assert.Equal(t, factBoard().snap, with.snap, "the tip a push states is compared, never shown")
}

func TestApply_APushRemembersItsTipOnlyWhenItStatesOne(t *testing.T) {
	assert.Len(t, pushed(t, push("feature", factSHA, "")).pending, 1)
	assert.Empty(t, pushed(t, push("feature", "", "")).pending, "a push that names no commit has nothing to compare")
}

func TestApply_APushIsComparedWithALaterCompleteRead(t *testing.T) {
	for name, tc := range map[string]struct {
		fact Fact
		want []Comparison
	}{
		"a head branch that reads as pushed": {
			push("feature", factSHA, ""),
			[]Comparison{{Fact: push("feature", factSHA, ""), Row: ItemPullRequest, Number: 1, Stated: factSHA, Read: factSHA}},
		},
		"a head branch that reads differently": {
			push("feature", factOtherSHA, ""),
			[]Comparison{{Fact: push("feature", factOtherSHA, ""), Row: ItemPullRequest, Number: 1, Stated: factOtherSHA, Read: factSHA, Differs: true}},
		},
		"the default branch that reads as pushed": {
			push("main", factSHA, ""),
			[]Comparison{{Fact: push("main", factSHA, ""), Row: ItemMainBranch, Stated: factSHA, Read: ShortSHA(factSHA)}},
		},
		"the default branch that reads differently": {
			push("main", factOtherSHA, ""),
			[]Comparison{{Fact: push("main", factOtherSHA, ""), Row: ItemMainBranch, Stated: factOtherSHA, Read: ShortSHA(factSHA), Differs: true}},
		},
		// A pull request's base says nothing about the commit, and a fork's head
		// branch is another repository's.
		"a branch only bases and forks have": {push("release/1.0", factSHA, ""), nil},
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(pushed(t, tc.fact), completeRead(6, nil), applyNow)

			assert.Equal(t, tc.want, eff.compared)
			assert.Empty(t, got.pending, "a push is compared once")
		})
	}
}

func TestApply_APushIsComparedByAnyKindOfCompleteRead(t *testing.T) {
	for name, read := range map[string]change{
		"a full read":   completeRead(6, nil),
		"a late read":   lateRead{seq: 6, read: completeRead(6, nil).forges[0]},
		"a scoped read": repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/a", branchOK: true, pullRequests: factBoard().snap.PullRequests, branch: &factBoard().snap.MainBranches[0]},
	} {
		t.Run(name, func(t *testing.T) {
			_, eff := apply(pushed(t, push("feature", factSHA, "")), read, applyNow)

			require.Len(t, eff.compared, 1)
			assert.False(t, eff.compared[0].Differs)
		})
	}
}

func TestApply_APushWaitsForARead_ThatCanAnswerForIt(t *testing.T) {
	for name, read := range map[string]change{
		"a read that began before it arrived": completeRead(5, nil),
		"a read that failed on the repo": completeRead(6, func(r *Result) {
			r.FailedRepos = []FailedRepo{{FullName: "o/a", PullRequests: true}}
		}),
		"a read that skipped the repo":  completeRead(6, func(r *Result) { r.Unchanged = []string{"o/a"} }),
		"a failed read":                 completeRead(6, func(r *Result) { r.Health.Reachable = false }),
		"a scoped read of the repo":     repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/a"},
		"a scoped read of another repo": repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/b", branchOK: true},
		"another forge's scoped read":   repoRead{forge: ForgeForgejo, seq: 6, fullName: "o/a", branchOK: true},
		"a poll":                        pollRead{forge: ForgeGitHub, seq: 6},
		"a forge still reading":         notAnswered(true, true),
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(pushed(t, push("feature", factOtherSHA, "")), read, applyNow)

			assert.Empty(t, eff.compared)
			assert.Len(t, got.pending, 1)
		})
	}
}

func TestApply_APushIsForgottenWhenTheRepoIsNoLongerListed(t *testing.T) {
	got, eff := apply(pushed(t, push("feature", factSHA, "")), completeRead(6, func(r *Result) {
		r.Repos = []Repo{{Forge: ForgeGitHub, FullName: "o/b"}}
	}), applyNow)

	assert.Empty(t, eff.compared)
	assert.Empty(t, got.pending)
}

func TestApply_APushIsForgottenAfterADay(t *testing.T) {
	got, _ := apply(pushed(t, push("feature", factSHA, "")), pollRead{forge: ForgeGitHub, seq: 6}, applyNow.Add(24*time.Hour))

	assert.Empty(t, got.pending)
}

func TestApply_PushesToOneBranchKeepTheNewest(t *testing.T) {
	first := push("feature", factSHA, "base")
	second := push("feature", factOtherSHA, factSHA)
	for name, tc := range map[string]struct {
		arrives []Fact
		want    string
	}{
		"in order":                {[]Fact{first, second}, factOtherSHA},
		"out of order":            {[]Fact{second, first}, factOtherSHA},
		"a replayed delivery":     {[]Fact{first, first}, factSHA},
		"two that don't continue": {[]Fact{first, push("feature", factOtherSHA, "elsewhere")}, factOtherSHA},
	} {
		t.Run(name, func(t *testing.T) {
			b := factBoard()
			for i, f := range tc.arrives {
				b, _ = apply(b, factArrived{fact: f, seq: uint64(5 + i)}, applyNow)
			}

			require.Len(t, b.pending, 1)
			assert.Equal(t, tc.want, b.pending[0].fact.Commit)
		})
	}
}

func TestApply_APushToAnotherBranchOrRepoIsKept(t *testing.T) {
	b := factBoard()
	for _, f := range []Fact{push("feature", factSHA, ""), push("main", factSHA, ""), {Kind: FactPush, Forge: ForgeGitHub, Repo: "o/b", Branch: "feature", Commit: factSHA}} {
		b, _ = apply(b, factArrived{fact: f}, applyNow)
	}

	assert.Len(t, b.pending, 3)
}

func TestApply_APushesPendingListIsBounded(t *testing.T) {
	b := factBoard()
	for i := range maxPendingFacts + 5 {
		f := push("feature", factSHA, "")
		f.Repo = fmt.Sprintf("o/many%d", i)
		b, _ = apply(b, factArrived{fact: f}, applyNow)
	}

	assert.Len(t, b.pending, maxPendingFacts)
}

func TestApply_LeavesTheGivenBoardsPushesAlone(t *testing.T) {
	b := factBoard()

	apply(b, factArrived{fact: push("feature", factSHA, "")}, applyNow)

	assert.Empty(t, b.pending)
}

func TestApply_APushIsNotComparedWithAForksHeadBranch(t *testing.T) {
	_, eff := apply(pushed(t, push("feature", factSHA, "")), completeRead(6, func(r *Result) {
		for i, pr := range r.PullRequests {
			if pr.CrossRepository {
				r.PullRequests[i].HeadSHA = factOtherSHA
			}
		}
	}), applyNow)

	require.Len(t, eff.compared, 1, "only the pull request from a branch of the repository")
	assert.Equal(t, 1, eff.compared[0].Number)
}

// Whatever order and however often a branch's pushes arrive, the board and
// what a read compares are those of one delivery of each in order.
func TestApply_PushDeliveriesInAnyOrderAndRepeatCompareAsOnceInOrder(t *testing.T) {
	first := push("feature", factSHA, "base")
	second := push("feature", factOtherSHA, factSHA)
	read := completeRead(7, func(r *Result) { r.PullRequests[0].HeadSHA = factOtherSHA })

	run := func(arrives []Fact, readAfter int) ([]Comparison, board) {
		b := factBoard()
		var got []Comparison
		for i, f := range arrives {
			if i == readAfter {
				var eff effects
				b, eff = apply(b, read, applyNow)
				got = append(got, eff.compared...)
			}
			b, _ = apply(b, factArrived{fact: f, seq: uint64(5 + i)}, applyNow)
		}
		if readAfter >= len(arrives) {
			var eff effects
			b, eff = apply(b, completeRead(99, func(r *Result) { r.PullRequests[0].HeadSHA = factOtherSHA }), applyNow)
			got = append(got, eff.compared...)
		}

		return got, b
	}
	want, wantBoard := run([]Fact{first, second}, 2)
	require.Len(t, want, 1)
	require.False(t, want[0].Differs)

	for name, tc := range map[string]struct {
		arrives []Fact
		readAt  int
	}{
		"reversed":                   {[]Fact{second, first}, 2},
		"repeated":                   {[]Fact{first, second, second, first}, 4},
		"older replayed after read":  {[]Fact{first, second, first}, 3},
		"newer replayed after read":  {[]Fact{second, second}, 2},
		"older arrives after a read": {[]Fact{second, first}, 1},
	} {
		t.Run(name, func(t *testing.T) {
			got, b := run(tc.arrives, tc.readAt)

			assert.Equal(t, want, got)
			assert.Equal(t, wantBoard.snap, b.snap)
			assert.Empty(t, b.pending)
		})
	}
}

func TestApply_AReplayedPushKeepsItsFirstArrival(t *testing.T) {
	f := push("feature", factSHA, "base")
	b := factBoard()
	b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	b, _ = apply(b, factArrived{fact: f, seq: 6}, applyNow.Add(time.Minute))

	require.Len(t, b.pending, 1)
	assert.Equal(t, uint64(5), b.pending[0].seq)
	assert.Equal(t, applyNow, b.pending[0].at)
}
