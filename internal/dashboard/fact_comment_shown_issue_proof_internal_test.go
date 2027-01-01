package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// Comments on issues are compared apart from those on pull requests, so what
// pull requests have shown doesn't date an issue on its own (#8234).
func TestReport_ACommentDatesAnIssueOnlyOnceIssueCommentsAreProvenToo(t *testing.T) {
	proven := FactComparisonCount{Agreed: trustedAgreements}
	for name, tc := range map[string]struct {
		pulls, issues FactComparisonCount
		dated         bool
	}{
		"both proven":                 {proven, proven, true},
		"too few issue comments":      {proven, FactComparisonCount{Agreed: trustedAgreements - 1}, false},
		"an issue comment differed":   {proven, FactComparisonCount{Agreed: trustedAgreements, Differed: 1}, false},
		"only issue comments proven":  {FactComparisonCount{}, proven, false},
		"a pull request one differed": {FactComparisonCount{Agreed: trustedAgreements, Differed: 1}, proven, false},
	} {
		t.Run(name, func(t *testing.T) {
			agg := NewAggregator(nil)
			agg.board = factBoard()
			agg.comparisons.counts = map[comparisonKey]FactComparisonCount{
				{ForgeGitHub, FactComment}:      tc.pulls,
				{ForgeGitHub, factIssueComment}: tc.issues,
			}

			agg.Report(commentOnIssueSeven(thenUnix))

			assert.Equal(t, tc.dated, issueSeven(agg.board).LastCommentAt != nil)
		})
	}
}

// Each forge proves its own issue comments.
func TestReport_IssueCommentProofOnAnotherForgeDoesNotCount(t *testing.T) {
	proven := FactComparisonCount{Agreed: trustedAgreements}
	agg := NewAggregator(nil)
	agg.board = factBoard()
	for i := range agg.snap.Issues {
		agg.snap.Issues[i].Forge = ForgeForgejo
	}
	agg.comparisons.counts = map[comparisonKey]FactComparisonCount{
		{ForgeForgejo, FactComment}:     proven,
		{ForgeGitHub, factIssueComment}: proven,
	}
	comment := commentOnIssueSeven(thenUnix)
	comment.Forge = ForgeForgejo

	agg.Report(comment)

	for _, i := range agg.snap.Issues {
		assert.Nil(t, i.LastCommentAt, "issue %d", i.Number)
	}
}
