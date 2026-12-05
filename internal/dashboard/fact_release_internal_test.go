package dashboard

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func released(tag string, at int64) Fact {
	f := fact(FactRelease)
	f.Tag, f.At = tag, at

	return f
}

// releasedBoard is a board that took each fact after read 5 began.
func releasedBoard(t *testing.T, fs ...Fact) board {
	t.Helper()
	b := factBoard()
	for _, f := range fs {
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	return b
}

func readLatest(seq uint64, release *MainBranchRelease) change {
	return completeRead(seq, func(r *Result) {
		for i := range r.MainBranches {
			if r.MainBranches[i].FullName == "o/a" {
				r.MainBranches[i].LatestRelease = release
			}
		}
	})
}

func TestApply_AReleaseIsRememberedAndShownNowhere(t *testing.T) {
	got, eff := apply(factBoard(), factArrived{fact: released("v2", thenUnix), seq: 5}, applyNow)

	assert.Equal(t, factBoard().snap, got.snap)
	assert.False(t, eff.wrote)
	assert.Equal(t, []Item{mainRow}, eff.fetch)
	require.Len(t, got.pending, 1)
	assert.Equal(t, "v2", got.pending[0].fact.Tag)
}

func TestApply_AReleaseIsComparedWithALaterCompleteRead(t *testing.T) {
	for name, tc := range map[string]struct {
		read *MainBranchRelease
		want []Comparison
	}{
		"read as the latest": {
			&MainBranchRelease{Tag: "v2"},
			[]Comparison{{Fact: released("v2", thenUnix), Row: ItemMainBranch, Stated: "v2", Read: "v2"}},
		},
		"read as another": {
			&MainBranchRelease{Tag: "v1"},
			[]Comparison{{Fact: released("v2", thenUnix), Row: ItemMainBranch, Stated: "v2", Read: "v1", Differs: true}},
		},
		// A read may make no request for the latest release, so none says nothing.
		"read with none": {nil, nil},
	} {
		t.Run(name, func(t *testing.T) {
			b := releasedBoard(t, released("v2", thenUnix))
			require.Len(t, b.pending, 1)

			got, eff := apply(b, readLatest(6, tc.read), applyNow)

			assert.Equal(t, tc.want, eff.compared)
			assert.Empty(t, got.pending, "a fact is compared once")
		})
	}
}

func TestApply_AReleaseThatStatesNoTagIsNotRemembered(t *testing.T) {
	assert.Empty(t, releasedBoard(t, released("", 0)).pending)
}

func TestApply_TheNewestReleaseIsTheOneCompared(t *testing.T) {
	older, newer := released("v1", thenUnix), released("v2", thenUnix+60)

	for name, order := range map[string][]Fact{
		"in order": {older, newer}, "reversed": {newer, older}, "repeated": {newer, older, newer, older},
	} {
		t.Run(name, func(t *testing.T) {
			b := releasedBoard(t, order...)
			require.Len(t, b.pending, 1)

			_, eff := apply(b, readLatest(6, &MainBranchRelease{Tag: "v1"}), applyNow)

			require.Len(t, eff.compared, 1)
			assert.Equal(t, "v2", eff.compared[0].Stated)
			assert.True(t, eff.compared[0].Differs)
		})
	}
}

// Two releases at the same time with different tags can't be put in order, so
// neither is compared, whichever came first and whichever the read says.
func TestApply_TwoReleasesAtTheSameTimeAreNotCompared(t *testing.T) {
	a, b := released("v1", thenUnix), released("v2", thenUnix)

	for name, order := range map[string][]Fact{"first then second": {a, b}, "second then first": {b, a}, "repeated": {a, b, a, b}} {
		for _, tag := range []string{"v1", "v2"} {
			t.Run(name+" read "+tag, func(t *testing.T) {
				board := releasedBoard(t, order...)
				require.Len(t, board.pending, 1)
				assert.True(t, board.pending[0].ambiguous)

				got, eff := apply(board, readLatest(6, &MainBranchRelease{Tag: tag}), applyNow)

				assert.Empty(t, eff.compared)
				assert.Empty(t, got.pending, "an ambiguous fact is forgotten at the read")
			})
		}
	}
}

func TestApply_ALaterReleaseEndsAnAmbiguousOne(t *testing.T) {
	b := releasedBoard(t, released("v1", thenUnix), released("v2", thenUnix), released("v3", thenUnix+5))
	require.Len(t, b.pending, 1)
	assert.False(t, b.pending[0].ambiguous)

	_, eff := apply(b, readLatest(6, &MainBranchRelease{Tag: "v3"}), applyNow)

	require.Len(t, eff.compared, 1)
	assert.Equal(t, "v3", eff.compared[0].Stated)
	assert.False(t, eff.compared[0].Differs)
}

func TestApply_ReleasesAreRememberedPerForgeAndRepository(t *testing.T) {
	other := released("v1", thenUnix)
	other.Repo = "o/b"
	elsewhere := released("v1", thenUnix)
	elsewhere.Forge = ForgeForgejo

	assert.Len(t, releasedBoard(t, released("v2", thenUnix), other).pending, 2)
	assert.Len(t, releasedBoard(t, released("v2", thenUnix), elsewhere).pending, 2)
}

func TestApply_AReleaseWaitsForARead_ThatCanAnswerForIt(t *testing.T) {
	for name, read := range map[string]change{
		"a read that began before it arrived": readLatest(5, &MainBranchRelease{Tag: "v1"}),
		"a read that skipped the repo": completeRead(6, func(r *Result) {
			r.Unchanged = []string{"o/a"}
			r.MainBranches[0].LatestRelease = &MainBranchRelease{Tag: "v1"}
		}),
		"a read that failed on the main branch": completeRead(6, func(r *Result) {
			r.FailedRepos = []FailedRepo{{FullName: "o/a", MainBranch: true}}
			r.MainBranches[0].LatestRelease = &MainBranchRelease{Tag: "v1"}
		}),
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(releasedBoard(t, released("v2", thenUnix)), read, applyNow)

			assert.Empty(t, eff.compared)
			assert.Len(t, got.pending, 1)
		})
	}
}

// Releases, pushes and conversation facts each have their own room, so a burst
// of one never evicts what another waits to compare.
func TestApply_ABurstOfReleasesKeepsOtherPendingFacts(t *testing.T) {
	b := factBoard()
	b, _ = apply(b, factArrived{fact: push("feature", factSHA, ""), seq: 5}, applyNow)
	b, _ = apply(b, factArrived{fact: commented(FactComment, thenUnix), seq: 5}, applyNow)
	for i := range maxPendingFacts + 5 {
		f := released("v1", thenUnix)
		f.Repo = fmt.Sprintf("o/many%d", i)
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	assert.Equal(t, map[FactKind]int{FactPush: 1, FactComment: 1, FactRelease: maxPendingFacts}, pendingByKind(b))
}

func TestApply_ABurstOfCommentsAndPushesKeepsAPendingRelease(t *testing.T) {
	b := releasedBoard(t, released("v2", thenUnix))
	for i := range maxPendingFacts + 5 {
		c := commented(FactComment, thenUnix)
		c.Number = i + 1
		b, _ = apply(b, factArrived{fact: c, seq: 5}, applyNow)
		p := push("feature", factSHA, "")
		p.Repo = fmt.Sprintf("o/many%d", i)
		b, _ = apply(b, factArrived{fact: p, seq: 5}, applyNow)
	}

	assert.Equal(t, 1, pendingByKind(b)[FactRelease])
	assert.Equal(t, maxPendingFacts, pendingByKind(b)[FactComment])
	assert.Equal(t, maxPendingFacts, pendingByKind(b)[FactPush])
}

// GitHub sends both published and released for one publish. The second copy,
// arriving after a read compared the first, is not compared again.
func TestApply_ACopyOfAComparedReleaseIsNotComparedAgain(t *testing.T) {
	b := releasedBoard(t, released("v2", thenUnix))
	b, eff := apply(b, readLatest(6, &MainBranchRelease{Tag: "v2"}), applyNow)
	require.Len(t, eff.compared, 1)

	b, _ = apply(b, factArrived{fact: released("v2", thenUnix), seq: 7}, applyNow)
	_, eff = apply(b, readLatest(8, &MainBranchRelease{Tag: "v2"}), applyNow)

	assert.Empty(t, eff.compared)
	assert.Empty(t, b.pending)
}

func TestApply_AnOlderReleaseAfterAComparedOneIsNotCompared(t *testing.T) {
	b := releasedBoard(t, released("v2", thenUnix+60))
	b, _ = apply(b, readLatest(6, &MainBranchRelease{Tag: "v2"}), applyNow)

	b, _ = apply(b, factArrived{fact: released("v1", thenUnix), seq: 7}, applyNow)

	assert.Empty(t, b.pending)
}

func TestApply_ANewerReleaseAfterAComparedOneIsCompared(t *testing.T) {
	b := releasedBoard(t, released("v2", thenUnix))
	b, _ = apply(b, readLatest(6, &MainBranchRelease{Tag: "v2"}), applyNow)

	b, _ = apply(b, factArrived{fact: released("v3", thenUnix+60), seq: 7}, applyNow)

	assert.Len(t, b.pending, 1)
}

func TestApply_ComparedReleasesAreBoundedAndApartFromPushes(t *testing.T) {
	b := factBoard()
	for i := range maxComparedFacts + 5 {
		b.rememberComparedRelease(pendingFact{fact: Fact{Kind: FactRelease, Forge: ForgeGitHub, Repo: fmt.Sprintf("o/many%d", i), Tag: "v1", At: thenUnix}, at: applyNow}, applyNow)
	}
	assert.Len(t, b.comparedReleases, maxComparedFacts)
	assert.Empty(t, b.compared, "pushes have a room of their own")
}

// comparedOnce is a board that compared release v2 of o/a, stated at thenUnix.
func comparedOnce(t *testing.T) board {
	t.Helper()
	b := releasedBoard(t, released("v2", thenUnix))
	b, eff := apply(b, readLatest(6, &MainBranchRelease{Tag: "v2"}), applyNow)
	require.Len(t, eff.compared, 1)

	return b
}

func TestApply_ACopyOfAComparedReleaseADayLaterIsComparedAsNew(t *testing.T) {
	b := comparedOnce(t)

	b, _ = apply(b, factArrived{fact: released("v2", thenUnix), seq: 7}, applyNow.Add(pendingLife))

	assert.Len(t, b.pending, 1)
}

func TestApply_ACopyOfAComparedReleaseJustUnderADayLaterIsDropped(t *testing.T) {
	b := comparedOnce(t)

	b, _ = apply(b, factArrived{fact: released("v2", thenUnix), seq: 7}, applyNow.Add(pendingLife-time.Second))

	assert.Empty(t, b.pending)
}

func TestApply_ACopyOfAComparedReleaseOfAnotherRepoOrForgeIsNotDropped(t *testing.T) {
	other := released("v2", thenUnix)
	other.Repo = "o/b"
	elsewhere := released("v2", thenUnix)
	elsewhere.Forge = ForgeForgejo

	for name, f := range map[string]Fact{"another repo": other, "another forge": elsewhere} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(comparedOnce(t), factArrived{fact: f, seq: 7}, applyNow)

			assert.Len(t, b.pending, 1)
		})
	}
}

func TestApply_AReleaseOfTheSameTimeButAnotherTagAfterACompareIsNotDropped(t *testing.T) {
	b, _ := apply(comparedOnce(t), factArrived{fact: released("v3", thenUnix), seq: 7}, applyNow)

	assert.Len(t, b.pending, 1)
}

func TestApply_AComparedReleaseReplacesTheOneBeforeItForTheRepository(t *testing.T) {
	b := comparedOnce(t)
	b, _ = apply(b, factArrived{fact: released("v3", thenUnix+60), seq: 7}, applyNow)
	b, eff := apply(b, readLatest(8, &MainBranchRelease{Tag: "v3"}), applyNow)
	require.Len(t, eff.compared, 1)

	require.Len(t, b.comparedReleases, 1)
	assert.Equal(t, "v3", b.comparedReleases[0].fact.Tag)
}

func TestApply_AnExpiredComparedReleaseIsPruned(t *testing.T) {
	b := comparedOnce(t)
	other := pendingFact{fact: Fact{Kind: FactRelease, Forge: ForgeGitHub, Repo: "o/b", Tag: "v1", At: thenUnix}, at: applyNow.Add(pendingLife)}

	b.rememberComparedRelease(other, applyNow.Add(pendingLife))

	require.Len(t, b.comparedReleases, 1)
	assert.Equal(t, "o/b", b.comparedReleases[0].fact.Repo)
}

// A read with no latest release compares nothing, so nothing is remembered and
// a copy of the release is compared as new. That is the documented limit.
func TestApply_AReleaseReadWithNoLatestReleaseIsNotRemembered(t *testing.T) {
	b := releasedBoard(t, released("v2", thenUnix))

	b, eff := apply(b, readLatest(6, nil), applyNow)

	assert.Empty(t, eff.compared)
	assert.Empty(t, b.comparedReleases)
}

func pendingByKind(b board) map[FactKind]int {
	out := map[FactKind]int{}
	for _, p := range b.pending {
		out[p.fact.Kind]++
	}

	return out
}
