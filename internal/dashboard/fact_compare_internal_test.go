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
		// No pull request here holds a base commit, and a fork's head branch is
		// another repository's.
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

// The cap drops the oldest, so what stays is the newest burst entries, in the
// order they arrived, with the latest fact last.
func TestApply_APushesPendingListKeepsTheNewestInArrivalOrder(t *testing.T) {
	b := factBoard()
	const extra = 5
	for i := range maxPendingFacts + extra {
		f := push("feature", factSHA, "")
		f.Repo = fmt.Sprintf("o/many%d", i)
		b, _ = apply(b, factArrived{fact: f}, applyNow)
	}

	repos := make([]string, 0, len(b.pending))
	for _, p := range b.pending {
		repos = append(repos, p.fact.Repo)
	}
	want := make([]string, 0, maxPendingFacts)
	for i := extra; i < maxPendingFacts+extra; i++ {
		want = append(want, fmt.Sprintf("o/many%d", i))
	}

	assert.Equal(t, want, repos)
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

// headAt is a complete read, numbered seq, in which pull request #1 is at tip.
func headAt(seq uint64, tip string) change {
	return completeRead(seq, func(r *Result) { r.PullRequests[0].HeadSHA = tip })
}

// deliver takes each push in turn, each after read seq-1 began, and returns
// the board.
func deliver(b board, seq uint64, fs ...Fact) board {
	for _, f := range fs {
		b, _ = apply(b, factArrived{fact: f, seq: seq}, applyNow)
		seq++
	}

	return b
}

// Pushes that arrive again or late, after a read compared them, are compared
// no more than once: a delivery counts once, and an older tip is not set
// against a read that has moved on.
func TestApply_APushThatArrivesAgainAfterItWasComparedIsNotComparedAgain(t *testing.T) {
	first := push("feature", factSHA, "base")
	second := push("feature", factOtherSHA, factSHA)
	for name, again := range map[string]Fact{
		"the older push":            first,
		"the newest push, repeated": second,
	} {
		t.Run(name, func(t *testing.T) {
			b := deliver(factBoard(), 5, first, second)
			b, eff := apply(b, headAt(7, factOtherSHA), applyNow)
			require.Len(t, eff.compared, 1)

			b = deliver(b, 8, again)
			b, eff = apply(b, headAt(10, factOtherSHA), applyNow)

			assert.Empty(t, eff.compared)
			assert.Empty(t, b.pending)
		})
	}
}

// A push that moves a branch back to an earlier commit is newer than the one
// before it, however alike their commits look.
func TestApply_APushBackToAnEarlierTipIsStillCompared(t *testing.T) {
	first := push("feature", factSHA, "base")
	second := push("feature", factOtherSHA, factSHA)
	for name, later := range map[string]Fact{
		"a revert":                          push("feature", factSHA, factOtherSHA),
		"a force-push to an older tip":      push("feature", factSHA, factOtherSHA),
		"the branch deleted and made again": push("feature", factSHA, ""),
	} {
		t.Run(name, func(t *testing.T) {
			b := deliver(factBoard(), 5, first, second)
			b, _ = apply(b, headAt(7, factOtherSHA), applyNow)

			b = deliver(b, 8, later)
			_, eff := apply(b, headAt(10, factSHA), applyNow)

			require.Len(t, eff.compared, 1)
			assert.False(t, eff.compared[0].Differs)
		})
	}

	t.Run("while the newer push is still waiting", func(t *testing.T) {
		b := deliver(factBoard(), 5, first, second, push("feature", factSHA, factOtherSHA))
		_, eff := apply(b, headAt(10, factSHA), applyNow)

		require.Len(t, eff.compared, 1)
		assert.False(t, eff.compared[0].Differs)
	})
}

// Reversed and repeated deliveries leave what one in-order delivery would.
func TestApply_PushDeliveriesInAnyOrderLeaveWhatInOrderLeaves(t *testing.T) {
	first := push("feature", factSHA, "base")
	second := push("feature", factOtherSHA, factSHA)
	want := deliver(factBoard(), 5, first, second)

	for name, arrives := range map[string][]Fact{
		"reversed": {second, first},
		"repeated": {first, second, second, first},
	} {
		t.Run(name, func(t *testing.T) {
			got := deliver(factBoard(), 5, arrives...)

			require.Len(t, got.pending, 1)
			assert.Equal(t, want.pending[0].fact, got.pending[0].fact)
			assert.Equal(t, want.snap, got.snap)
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

// A push can land between a delivery and the read that follows it, and its own
// delivery can arrive after that read was compared. The read then holds a tip
// the first delivery couldn't have named: it is newer, not different.
func TestApply_ANewerPushThatArrivesAfterTheComparisonWithdrawsTheDifference(t *testing.T) {
	first := push("feature", factSHA, "base")
	newer := push("feature", factOtherSHA, factSHA)

	compared := func(t *testing.T) (board, []Comparison) {
		t.Helper()
		b, eff := apply(deliver(factBoard(), 5, first), headAt(7, factOtherSHA), applyNow)
		require.Len(t, eff.compared, 1)
		require.True(t, eff.compared[0].Differs)

		return b, eff.compared
	}

	t.Run("the delivery that follows it and names the tip the read had", func(t *testing.T) {
		b, was := compared(t)

		got, eff := apply(b, factArrived{fact: newer, seq: 8}, applyNow)

		assert.Equal(t, was, eff.withdrawn)
		assert.Len(t, got.pending, 1, "the newer push is still compared with a read of its own")
	})

	t.Run("only once, however often it arrives", func(t *testing.T) {
		b, _ := compared(t)
		b, _ = apply(b, factArrived{fact: newer, seq: 8}, applyNow)

		_, eff := apply(b, factArrived{fact: newer, seq: 9}, applyNow)

		assert.Empty(t, eff.withdrawn)
	})

	t.Run("not a push that names another tip than the read had", func(t *testing.T) {
		b, _ := compared(t)

		_, eff := apply(b, factArrived{fact: push("feature", factSHA, factSHA), seq: 8}, applyNow)

		assert.Empty(t, eff.withdrawn)
	})

	t.Run("not a push that doesn't follow the one compared", func(t *testing.T) {
		b, _ := compared(t)

		_, eff := apply(b, factArrived{fact: push("feature", factOtherSHA, "elsewhere"), seq: 8}, applyNow)

		assert.Empty(t, eff.withdrawn)
	})

	t.Run("not a push of another forge", func(t *testing.T) {
		b, _ := compared(t)
		other := newer
		other.Forge = ForgeForgejo

		_, eff := apply(b, factArrived{fact: other, seq: 8}, applyNow)

		assert.Empty(t, eff.withdrawn)
	})

	t.Run("not a push to another branch", func(t *testing.T) {
		b, _ := compared(t)

		_, eff := apply(b, factArrived{fact: push("other", factOtherSHA, factSHA), seq: 8}, applyNow)

		assert.Empty(t, eff.withdrawn)
	})

	t.Run("not once the comparison is a day old", func(t *testing.T) {
		b, _ := compared(t)

		_, eff := apply(b, factArrived{fact: newer, seq: 8}, applyNow.Add(pendingLife))

		assert.Empty(t, eff.withdrawn)
	})

	t.Run("not a difference only some of whose reads the push explains", func(t *testing.T) {
		b := deliver(factBoard(), 5, first)
		b, eff := apply(b, completeRead(7, func(r *Result) {
			r.PullRequests[0].HeadSHA = factOtherSHA
			r.PullRequests[0].BaseBranch, r.PullRequests[0].BaseSHA = "feature", "elsewhere"
		}), applyNow)
		require.Len(t, eff.compared, 2)

		_, eff = apply(b, factArrived{fact: newer, seq: 8}, applyNow)

		assert.Empty(t, eff.withdrawn)
	})

	t.Run("not an agreement", func(t *testing.T) {
		b, eff := apply(deliver(factBoard(), 5, first), headAt(7, factSHA), applyNow)
		require.False(t, eff.compared[0].Differs)

		_, eff = apply(b, factArrived{fact: newer, seq: 8}, applyNow)

		assert.Empty(t, eff.withdrawn)
	})
}

// A read that still holds the tip before the push is behind it, a cause the
// record names apart from the rest.
func TestApply_AReadAtTheTipBeforeThePushIsBehindIt(t *testing.T) {
	for name, tc := range map[string]struct {
		read   string
		behind bool
	}{
		"the tip before":              {factOtherSHA, true},
		"the tip before, abbreviated": {ShortSHA(factOtherSHA), true},
		"another tip":                 {"elsewhere", false},
	} {
		t.Run(name, func(t *testing.T) {
			f := push("feature", factSHA, factOtherSHA)
			_, eff := apply(deliver(factBoard(), 5, f), headAt(7, tc.read), applyNow)

			require.Len(t, eff.compared, 1)
			assert.Equal(t, tc.behind, eff.compared[0].Behind)
		})
	}

	t.Run("an agreement is never behind", func(t *testing.T) {
		f := push("feature", factSHA, factSHA)
		_, eff := apply(deliver(factBoard(), 5, f), headAt(7, factSHA), applyNow)

		require.Len(t, eff.compared, 1)
		assert.False(t, eff.compared[0].Behind)
	})

	t.Run("a push that names no tip before it is never behind", func(t *testing.T) {
		_, eff := apply(deliver(factBoard(), 5, push("feature", factSHA, "")), headAt(7, ""), applyNow)

		for _, c := range eff.compared {
			assert.False(t, c.Behind)
		}
	})
}
