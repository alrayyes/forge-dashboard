package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// closedIssue is a statement that issue number of o/a was closed.
func closedIssue(number int) Fact {
	f := fact(FactIssueClosed)
	f.Number = number

	return f
}

// comparedIssueState is a board on which issue 1's closing has been compared
// with a read that no longer lists it.
func comparedIssueState(t *testing.T) board {
	t.Helper()
	b, _ := apply(factBoard(), factArrived{fact: closedIssue(1), seq: 5, noteOnly: true}, applyNow)
	b, eff := apply(b, completeRead(6, nil), applyNow)
	require.NotEmpty(t, eff.compared)

	return b
}

func TestApply_ACopyOfAComparedIssueStateADayLaterIsComparedAsNew(t *testing.T) {
	b, _ := apply(comparedIssueState(t), factArrived{fact: closedIssue(1), seq: 7, noteOnly: true}, applyNow.Add(pendingLife))
	assert.Len(t, b.pending, 1)

	b, _ = apply(comparedIssueState(t), factArrived{fact: closedIssue(1), seq: 7, noteOnly: true}, applyNow.Add(pendingLife-time.Second))
	assert.Empty(t, b.pending)
}

func TestApply_ComparedIssueStatesAreBoundedPrunedAndApartFromPullRequestStates(t *testing.T) {
	b := comparedIssueState(t)
	for i := range maxComparedFacts + 5 {
		b.rememberComparedState(pendingFact{fact: closedIssue(i + 2), at: applyNow}, applyNow)
	}
	assert.Len(t, b.comparedIssueStates, maxComparedFacts)
	assert.Empty(t, b.comparedStates)

	b.rememberComparedState(pendingFact{fact: closedIssue(1), at: applyNow.Add(pendingLife)}, applyNow.Add(pendingLife))
	assert.Len(t, b.comparedIssueStates, 1)
}
