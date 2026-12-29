package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// deliverAsTheHandlerDoes reports the facts as they arrive and then has what
// they reach fetched, which is the path a webhook takes.
func (f *targetFixture) deliverAsTheHandlerDoes(t *testing.T, facts ...dashboard.Fact) {
	t.Helper()

	c := dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main", Facts: facts}
	f.agg.Delivered(c)
	if !f.agg.RefreshTargetedDebounced(t.Context(), c, "o", "a") {
		f.agg.RefreshRepoDebounced(t.Context(), dashboard.ForgeGitHub, "o", "a", tfRepo)
	}
}

// readRequiringUpToDate runs the fetch the delivery asked for and then a full
// read, both finding that the base of #3, on main, requires it up to date.
func (f *targetFixture) readRequiringUpToDate(t *testing.T) {
	t.Helper()

	required := true
	f.src.setRepo(tfRepo, []dashboard.PullRequest{
		{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 3, Title: "three", BaseBranch: "main", HeadBranch: "other", BaseRequiresUpToDate: &required},
	})
	f.clock.Advance(time.Minute)
	f.agg.Refresh(t.Context())
}

func ruleStatement(ruleset int64) dashboard.Fact {
	fact := tf(dashboard.FactBranchRule)
	fact.Branch, fact.Rule, fact.Ruleset = "main", "main", ruleset
	fact.UpToDate, fact.At = dashboard.UpToDateRequired, 1796119200

	return fact
}

func TestAggregator_ARuleStatementSurvivesTheFetchItsDeliveryAsksFor(t *testing.T) {
	t.Parallel()

	ofRuleset := tf(dashboard.FactBranchRule)
	ofRuleset.Ruleset, ofRuleset.At = 7, 1796119200

	for name, tc := range map[string]struct {
		kind  dashboard.FactKind
		facts []dashboard.Fact
	}{
		"a ruleset":         {"ruleset", []dashboard.Fact{ofRuleset, ruleStatement(7)}},
		"a protection rule": {dashboard.FactBranchRule, []dashboard.Fact{ruleStatement(0)}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newTargetFixture(t)

			f.deliverAsTheHandlerDoes(t, tc.facts...)
			f.readRequiringUpToDate(t)

			assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, f.agg.FactComparisons(dashboard.ForgeGitHub, tc.kind))
		})
	}
}

// Naming what a rule delivery reaches must not report it again: by then a newer
// delivery may have taken its statement back.
func TestAggregator_NamingARuleDeliveryLateDoesNotBringItsStatementBack(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)
	stated := dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main", Facts: []dashboard.Fact{ruleStatement(0)}}
	deleted := ruleStatement(0)
	deleted.UpToDate = ""

	f.agg.Delivered(stated)
	f.agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main", Facts: []dashboard.Fact{deleted}})
	require.True(t, f.agg.RefreshTargetedDebounced(t.Context(), stated, "o", "a"))
	f.readRequiringUpToDate(t)

	assert.Zero(t, f.agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactBranchRule))
}
