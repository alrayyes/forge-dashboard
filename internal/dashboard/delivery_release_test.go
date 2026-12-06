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

// A release a delivery says was deleted is set against the next complete read:
// the tag must no longer be the latest. Its count is apart from the publishes'.
func TestAggregator_Delivered_CountsARemovedReleaseAgainstTheNextRead(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		read string
		want dashboard.FactComparisonCount
	}{
		"a read that no longer has it": {"v1", dashboard.FactComparisonCount{Agreed: 1}},
		"a read that still has it":     {"v2", dashboard.FactComparisonCount{Differed: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := shownRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			src.result.MainBranches[0].LatestRelease = &dashboard.MainBranchRelease{Tag: "v2"}
			agg.Refresh(t.Context())

			gone := dashboard.Fact{Kind: dashboard.FactReleaseRemoved, Forge: dashboard.ForgeGitHub, Repo: "o/r", Tag: "v2", At: 1796119200}
			agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main", Facts: []dashboard.Fact{gone}})
			src.result.MainBranches[0].LatestRelease = &dashboard.MainBranchRelease{Tag: tc.read}
			agg.Refresh(t.Context())

			assert.Equal(t, tc.want, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactReleaseRemoved))
			assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactRelease), "publishes keep their own count")
		})
	}
}

// A statement of another forge answers to no row of this one, so it is counted
// under neither forge.
func TestAggregator_Delivered_DoesNotCountAnotherForgesRemovedRelease(t *testing.T) {
	t.Parallel()
	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	gone := dashboard.Fact{Kind: dashboard.FactReleaseRemoved, Forge: dashboard.ForgeForgejo, Repo: "o/r", Tag: "v2", At: 1796119200}
	agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: "o/r", Facts: []dashboard.Fact{gone}})
	src.result.MainBranches[0].LatestRelease = &dashboard.MainBranchRelease{Tag: "v2"}
	agg.Refresh(t.Context())

	assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactReleaseRemoved))
	assert.Zero(t, agg.FactComparisons(dashboard.ForgeForgejo, dashboard.FactReleaseRemoved))
}

// Deleting a release that isn't the latest agrees with any read, so it counts
// as nothing: an old tag, while the board shows another as the latest.
func TestAggregator_Delivered_DoesNotCountTheRemovalOfAReleaseThatWasNotTheLatest(t *testing.T) {
	t.Parallel()
	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	src.result.MainBranches[0].LatestRelease = &dashboard.MainBranchRelease{Tag: "v3"}
	agg.Refresh(t.Context())

	gone := dashboard.Fact{Kind: dashboard.FactReleaseRemoved, Forge: dashboard.ForgeGitHub, Repo: "o/r", Tag: "v1", At: 1796019200}
	agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main", Facts: []dashboard.Fact{gone}})
	agg.Refresh(t.Context())

	assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactReleaseRemoved))
}
