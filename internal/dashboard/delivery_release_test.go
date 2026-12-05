package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A release a delivery states is set against the next complete read, and the
// record says how often the two agreed.
func TestAggregator_Delivered_CountsAReleaseAgainstTheNextRead(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		read string
		want dashboard.FactComparisonCount
	}{
		"a read that agrees":  {"v2", dashboard.FactComparisonCount{Agreed: 1}},
		"a read that differs": {"v1", dashboard.FactComparisonCount{Differed: 1}},
		// Only a guard: it passes without any release code.
		"a read with no latest release": {"", dashboard.FactComparisonCount{}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := shownRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())

			published := dashboard.Fact{Kind: dashboard.FactRelease, Forge: dashboard.ForgeGitHub, Repo: "o/r", Tag: "v2", At: 1796119200}
			agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main", Facts: []dashboard.Fact{published}})
			if tc.read != "" {
				src.result.MainBranches[0].LatestRelease = &dashboard.MainBranchRelease{Tag: tc.read}
			} else {
				src.result.MainBranches[0].LatestRelease = nil
			}
			agg.Refresh(t.Context())

			assert.Equal(t, tc.want, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactRelease))
		})
	}
}
