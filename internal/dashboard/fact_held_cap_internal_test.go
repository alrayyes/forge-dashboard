package dashboard

import (
	"fmt"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func heldAt(n int) factArrived {
	return factArrived{fact: Fact{Kind: FactCheck, Forge: ForgeGitHub, Repo: "o/a", Commit: fmt.Sprintf("%040x", n)}, seq: uint64(max(n, 0))}
}

func TestBoardHold_DropsTheOldestPastTheCap(t *testing.T) {
	b := factBoard()
	for i := range maxHeldFacts + 1 {
		b.hold(heldAt(i), applyNow)
	}

	require.Len(t, b.held, maxHeldFacts)
	assert.Equal(t, heldAt(1).fact, b.held[0].fact)
}

func TestBoardHold_DoesNotCopyTheFactsAlreadyHeld(t *testing.T) {
	b := factBoard()
	b.held = make([]heldFact, 0, 2*maxHeldFacts)
	for i := range maxHeldFacts - 1 {
		b.hold(heldAt(i), applyNow)
	}
	next := []factArrived{heldAt(maxHeldFacts), heldAt(maxHeldFacts + 1)}

	allocs := testing.AllocsPerRun(1, func() {
		b.hold(next[0], applyNow)
		next = next[1:]
	})

	assert.Zero(t, allocs)
}

// failingRead is a complete read that finds #2, whose head is the commit the
// first held fact names, failing its checks.
func failingRead() fullRead {
	return completeRead(9, func(res *Result) {
		res.PullRequests = slices.Clone(res.PullRequests)
		for i := range res.PullRequests {
			if res.PullRequests[i].Repo == "o/a" && res.PullRequests[i].Number == 2 && res.PullRequests[i].Forge == ForgeGitHub {
				res.PullRequests[i].CI = CIFailure
			}
		}
	})
}

func capDropped(commit string) board {
	b := factBoard()
	b.hold(factArrived{fact: Fact{Kind: FactCheck, Forge: ForgeGitHub, Repo: "o/a", Commit: commit}, seq: 1}, applyNow)
	for i := range maxHeldFacts - 1 {
		b.hold(heldAt(i), applyNow)
	}
	b.hold(factArrived{fact: Fact{Kind: FactCheck, Forge: ForgeGitHub, Repo: "o/a", Commit: factSHA}, seq: 1}, applyNow)

	return b
}

func TestApply_AFactTheCapDroppedLeavesTheNextFullReadRight(t *testing.T) {
	capped := capDropped(factOtherSHA)
	require.NotContains(t, commitsHeld(capped), factOtherSHA, "the cap dropped the first fact")
	want, _ := apply(factBoard(), failingRead(), applyNow)

	got, _ := apply(capped, failingRead(), applyNow)

	require.Equal(t, CIFailure, got.snap.PullRequests[1].CI)
	assert.Equal(t, want.snap.PullRequests, got.snap.PullRequests)
}

func TestApply_ARowANamedFactStaysHeldAfterTheCapDroppedAnother(t *testing.T) {
	got, _ := apply(capDropped(factOtherSHA), failingRead(), applyNow)

	assert.Contains(t, commitsHeld(got), factSHA)
}

func commitsHeld(b board) []string {
	var out []string
	for _, h := range b.held {
		out = append(out, h.fact.Commit)
	}

	return out
}
