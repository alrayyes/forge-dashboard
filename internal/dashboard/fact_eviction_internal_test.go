package dashboard

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// evictionExtra is how many records a burst makes past a bound.
const evictionExtra = 5

// evictionFact is the i-th fact of a burst of kind. Each one has a repository
// of its own, so none of them stands for the same subject as another.
func evictionFact(kind FactKind, i int) Fact {
	f := fact(kind)
	f.Repo = fmt.Sprintf("o/many%d", i)
	f.Number, f.Tag, f.Rule, f.UpToDate, f.Branch = 1, "v1", "r", "a", "feature"
	f.Visibility, f.Title, f.At = "public", "x", thenUnix

	return f
}

// repoRun is the repositories of the facts in list, oldest first.
func repoRun(list []pendingFact) []string {
	out := make([]string, 0, len(list))
	for _, p := range list {
		out = append(out, p.fact.Repo)
	}

	return out
}

// repoSpan is the repositories evictionFact names for the burst entries from
// through to, not including to.
func repoSpan(from, to int) []string {
	out := make([]string, 0, to-from)
	for i := from; i < to; i++ {
		out = append(out, fmt.Sprintf("o/many%d", i))
	}

	return out
}

// Every compared list drops its oldest record to take room for the newest, one
// at a time once the bound is reached. Counting alone would pass a list that
// kept the first thousand and refused the rest, so each insert at the bound
// is counted and the survivors are named.
func TestApply_EveryComparedListDropsTheOldestPastItsBound(t *testing.T) {
	for _, tc := range []struct {
		name     string
		kind     FactKind
		remember func(b *board, p pendingFact)
		list     func(b *board) []pendingFact
	}{
		{"pushes", FactPush, func(b *board, p pendingFact) { b.rememberCompared(p, applyNow) }, func(b *board) []pendingFact { return b.compared }},
		{"releases", FactRelease, func(b *board, p pendingFact) { b.rememberComparedRelease(p, applyNow) }, func(b *board) []pendingFact { return b.comparedReleases }},
		{"removals", FactReleaseRemoved, func(b *board, p pendingFact) { b.rememberComparedRemoval(p, applyNow) }, func(b *board) []pendingFact { return b.comparedRemovals }},
		{"advisories", FactAdvisory, func(b *board, p pendingFact) { b.rememberComparedAlert(p, applyNow) }, func(b *board) []pendingFact { return b.comparedAdvisories }},
		{"rules", FactBranchRule, func(b *board, p pendingFact) { b.rememberComparedRule(p, applyNow) }, func(b *board) []pendingFact { return b.comparedRules }},
		{"visibilities", FactVisibility, func(b *board, p pendingFact) { b.rememberComparedVisibility(p, applyNow) }, func(b *board) []pendingFact { return b.comparedVisibilities }},
		{"comments", FactComment, func(b *board, p pendingFact) { b.rememberComparedComment(p, applyNow) }, func(b *board) []pendingFact { return b.comparedComments }},
		{"pull request titles", FactPullRequestTitle, func(b *board, p pendingFact) { b.rememberComparedTitle(p, applyNow) }, func(b *board) []pendingFact { return b.comparedPullRequestTitles }},
		{"issue titles", FactIssueTitle, func(b *board, p pendingFact) { b.rememberComparedTitle(p, applyNow) }, func(b *board) []pendingFact { return b.comparedIssueTitles }},
		{"pull request states", FactPullRequestMerged, func(b *board, p pendingFact) { b.rememberComparedState(p, applyNow) }, func(b *board) []pendingFact { return b.comparedStates }},
		{"issue states", FactIssueClosed, func(b *board, p pendingFact) { b.rememberComparedState(p, applyNow) }, func(b *board) []pendingFact { return b.comparedIssueStates }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b := newBoard()
			for i := range maxComparedFacts + evictionExtra {
				tc.remember(&b, pendingFact{fact: evictionFact(tc.kind, i), at: applyNow})
				if i >= maxComparedFacts-1 {
					require.Len(t, tc.list(&b), maxComparedFacts, "after insert %d", i)
				}
			}

			got := repoRun(tc.list(&b))
			assert.Equal(t, repoSpan(evictionExtra, maxComparedFacts+evictionExtra), got,
				"the five oldest are gone, the rest stay in arrival order with the newest last")
			assert.NotContains(t, got, "o/many0", "the oldest record is gone")
			assert.Equal(t, fmt.Sprintf("o/many%d", maxComparedFacts+evictionExtra-1), got[len(got)-1], "the newest record stays")
		})
	}
}

// Every pending class drops the oldest of its own class past the bound, one at
// a time, and leaves the others be.
func TestApply_EveryPendingClassDropsTheOldestPastItsBound(t *testing.T) {
	for _, kind := range []FactKind{
		FactPush, FactRelease, FactReleaseRemoved, FactAdvisory, FactBranchRule, FactVisibility,
		FactPullRequestTitle, FactIssueTitle, FactPullRequestMerged, FactIssueClosed, FactComment,
	} {
		t.Run(string(kind), func(t *testing.T) {
			b := newBoard()
			for i := range maxPendingFacts + evictionExtra {
				b.keepPending(factArrived{fact: evictionFact(kind, i)}, applyNow, func(pendingFact) bool { return false })
				if i >= maxPendingFacts-1 {
					require.Len(t, b.pending, maxPendingFacts, "after insert %d", i)
				}
			}

			got := repoRun(b.pending)
			assert.Equal(t, repoSpan(evictionExtra, maxPendingFacts+evictionExtra), got,
				"the five oldest are gone, the rest stay in arrival order with the newest last")
			assert.NotContains(t, got, "o/many0", "the oldest record is gone")
		})
	}
}
