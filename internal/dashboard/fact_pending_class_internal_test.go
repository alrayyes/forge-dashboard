package dashboard

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
)

// A removed release is kept in a room of its own, apart from the conversation
// facts that every kind without a room falls into.
func TestPendingClass_ARemovedReleaseHasItsOwn(t *testing.T) {
	assert.Equal(t, FactReleaseRemoved, pendingClass(FactReleaseRemoved))
}

// A burst of removals must not push out a pending push, release or comment.
func TestApply_ABurstOfRemovalsKeepsPendingPushesReleasesAndComments(t *testing.T) {
	b := removedBoard(t, released("v2", thenUnix))
	b, _ = apply(b, factArrived{fact: push("feature", factSHA, ""), seq: 5}, applyNow)
	b, _ = apply(b, factArrived{fact: commented(FactComment, thenUnix), seq: 5}, applyNow)
	for i := range maxPendingFacts + 5 {
		f := removed("v1", thenUnix)
		f.Repo = fmt.Sprintf("o/many%d", i)
		b = arrive(b, f, 5, applyNow)
	}

	assert.Equal(t,
		map[FactKind]int{FactPush: 1, FactRelease: 1, FactComment: 1, FactReleaseRemoved: maxPendingFacts},
		pendingByKind(b))
}
