package dashboard

import (
	"fmt"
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

func TestApply_AFactTheCapDroppedLeavesTheNextFullReadRight(t *testing.T) {
	b := factBoard()
	for i := range maxHeldFacts + 1 {
		b.hold(heldAt(i), applyNow)
	}

	got, _ := apply(b, completeRead(9, nil), applyNow)

	assert.Equal(t, factBoard().snap.PullRequests, got.snap.PullRequests)
}
