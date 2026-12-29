package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ofRuleset is what ruleset id of o/a states: nothing for a branch when name is
// empty, or that name must be up to date.
func ofRuleset(id int64, name string, at int64) Fact {
	f := ruled(name, "", at)
	f.Ruleset = id
	if name != "" {
		f.UpToDate, f.Branch = UpToDateRequired, name
	}

	return f
}

func TestApply_ARulesetStatementIsComparedWithALaterRead(t *testing.T) {
	b := ruleBoard(t, ofRuleset(7, "", thenUnix), ofRuleset(7, "main", thenUnix))

	_, eff := apply(b, readRule(6, "main", no()), applyNow)

	require.Len(t, eff.compared, 2)
	assert.True(t, eff.compared[0].Differs)
}

func TestApply_ARulesetChangeTakesBackWhatItStatedBefore(t *testing.T) {
	for name, at := range map[string]int64{"later": thenUnix + 60, "deleted at the same time": thenUnix} {
		t.Run(name, func(t *testing.T) {
			b := ruleBoard(t, ofRuleset(7, "main", thenUnix), ofRuleset(7, "", at))

			assert.Empty(t, b.pending)
		})
	}
}

func TestApply_AnOlderRulesetDeliveryTakesNothingBack(t *testing.T) {
	b := ruleBoard(t, ofRuleset(7, "main", thenUnix+60), ofRuleset(7, "", thenUnix))

	require.Len(t, b.pending, 1)
}

func TestApply_ARulesetIsKeptApartFromOthersAndFromAProtectionRule(t *testing.T) {
	b := ruleBoard(t,
		ruled("main", UpToDateRequired, thenUnix), ofRuleset(7, "main", thenUnix),
		ofRuleset(8, "main", thenUnix), ofRuleset(8, "", thenUnix+60))

	require.Len(t, b.pending, 2)
}

// A rule deleted, or whose checks stopped being enforced, leaves nothing of the
// earlier statement to hold against a read.
func TestApply_ARuleThatStopsStatingTakesBackItsStatement(t *testing.T) {
	for name, at := range map[string]int64{"edited later": thenUnix + 60, "deleted at the same time": thenUnix} {
		t.Run(name, func(t *testing.T) {
			b := ruleBoard(t, ruled("main", UpToDateRequired, thenUnix), ruled("main", "", at))

			assert.Empty(t, b.pending)
		})
	}
}

// Rulesets are counted apart, so neither a difference nor a proof of theirs
// reaches classic protection rules.
func TestComparisonKeys_ARulesetIsCountedApart(t *testing.T) {
	c := Comparison{Fact: ofRuleset(7, "main", thenUnix), Row: ItemPullRequest}

	assert.Equal(t, []comparisonKey{{ForgeGitHub, factRuleset}}, comparisonKeys(c))
}

func TestAggregator_ARulesetIsProvenByItsOwnRecord(t *testing.T) {
	a := &Aggregator{comparisons: &comparisonLog{connections: map[Forge]string{ForgeGitHub: "c"}}}
	for range trustedAgreements {
		a.comparisons.add("c", comparisonKey{ForgeGitHub, FactBranchRule}, "", false)
	}

	assert.False(t, a.proves(ofRuleset(7, "main", thenUnix)))

	for range trustedAgreements {
		a.comparisons.add("c", comparisonKey{ForgeGitHub, factRuleset}, "", false)
	}

	assert.True(t, a.proves(ofRuleset(7, "main", thenUnix)))
}
