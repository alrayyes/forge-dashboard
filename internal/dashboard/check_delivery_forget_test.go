package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A check that hasn't finished says the commit's runs are going, so what a
// source remembers about them, such as which are held for approval, is stale.
func TestAggregator_RecordCheckFacts_ForgetsACommitWithAnUnfinishedCheck(t *testing.T) {
	t.Parallel()

	fact := func(name string, status dashboard.CheckStatus) dashboard.CheckFact {
		return dashboard.CheckFact{
			Forge: dashboard.ForgeGitHub, Repo: "o/r", Commit: "aaaaaaa",
			Source: "workflow", Name: name, Status: status,
		}
	}
	forgotten := []dashboard.Fact{{Kind: dashboard.FactCheck, Forge: dashboard.ForgeGitHub, Repo: "o/r", Commit: "aaaaaaa"}}

	for name, tc := range map[string]struct {
		facts []dashboard.CheckFact
		want  []dashboard.Fact
	}{
		"queued":          {[]dashboard.CheckFact{fact("test", dashboard.CheckStatusQueued)}, forgotten},
		"in progress":     {[]dashboard.CheckFact{fact("test", dashboard.CheckStatusInProgress)}, forgotten},
		"completed":       {[]dashboard.CheckFact{fact("test", dashboard.CheckStatusCompleted)}, nil},
		"one commit once": {[]dashboard.CheckFact{fact("test", dashboard.CheckStatusQueued), fact("lint", dashboard.CheckStatusQueued)}, forgotten},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			source := shownRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{source})

			agg.RecordCheckFacts(tc.facts)

			assert.Equal(t, tc.want, source.forgotten)
		})
	}
}
