package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// The live record since 2026-12-20 (#8234): GitHub's alerts agreed five times
// and differed once, on severity, and no read has been compared with a
// repository or ruleset delivery. None of the three is proven, so each leaves
// its rows as read and has the forge read again.
func TestDelivered_AKindTheRecordHasNotProvenKeepsTheRefreshPath(t *testing.T) {
	alert := fact(FactAdvisory)
	alert.Number, alert.Severity, alert.At = 3, SeverityHigh, thenUnix
	ruleset := ofRuleset(7, "main", thenUnix)

	proven := FactComparisonCount{Agreed: trustedAgreements}
	for name, tc := range map[string]struct {
		fact   Fact
		record map[comparisonKey]FactComparisonCount
	}{
		"an alert whose severity differed once": {
			alert,
			map[comparisonKey]FactComparisonCount{{ForgeGitHub, FactAdvisory}: {Agreed: 5, Differed: 1}},
		},
		"a severity difference outweighs any number of agreements": {
			alert,
			map[comparisonKey]FactComparisonCount{{ForgeGitHub, FactAdvisory}: {Agreed: 500, Differed: 1}},
		},
		"a ruleset never compared, whatever protection rules have shown": {
			ruleset,
			map[comparisonKey]FactComparisonCount{{ForgeGitHub, FactBranchRule}: proven},
		},
		"a ruleset proven on the other forge only": {
			ruleset,
			map[comparisonKey]FactComparisonCount{{ForgeForgejo, factRuleset}: proven},
		},
		"a repository made private, never compared": {seen(VisibilityPrivate, thenUnix), nil},
		"a repository made private, proven on the other forge only": {
			seen(VisibilityPrivate, thenUnix),
			map[comparisonKey]FactComparisonCount{{ForgeForgejo, FactVisibility}: proven},
		},
		"a repository archived":       {fact(FactArchived), nil},
		"any other repository change": {fact(FactRepository), nil},
	} {
		t.Run(name, func(t *testing.T) {
			agg := NewAggregator(nil)
			agg.board = factBoard()
			agg.board.snap.Repos[0].Visibility = VisibilityPublic
			agg.comparisons.counts = tc.record
			before := agg.snap

			fetch := agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", DefaultBranch: "main", Facts: []Fact{tc.fact}})

			assert.True(t, fetch, "the forge is read")
			assert.Equal(t, before, agg.snap, "no row is set from it")
			assert.Empty(t, agg.rechecking, "and none is marked")
		})
	}
}
