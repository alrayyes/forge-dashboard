package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A behind branch that auto-merge is waiting on is brought up to date even
// where nothing else turned updates on.

func sourceWithPR(pr dashboard.PullRequest) *fakeBranchUpdaterSource {
	return &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // fakeBranchUpdaterSource also carries mu/updated; an unkeyed literal would need every field
		Health:       dashboard.ForgeHealth{Forge: pr.Forge, Reachable: true},
		PullRequests: []dashboard.PullRequest{pr},
	}}}
}

func TestAggregator_Refresh_UpdatesABranchAutoMergeIsWaitingOn(t *testing.T) {
	t.Parallel()
	src := sourceWithPR(behindUnderAutoMerge())

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(&fakeAutoUpdateBranchLister{})
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1"}, src.updatedBranches())
}

// Forgejo's app-held auto-merge is not on the snapshot, only in the store.
func TestAggregator_Refresh_UpdatesABranchTheDashboardsOwnAutoMergeIsWaitingOn(t *testing.T) {
	t.Parallel()
	pr := behindUnderAutoMerge()
	pr.Forge, pr.AutoMergeEnabled = dashboard.ForgeForgejo, nil
	src := sourceWithPR(pr)

	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(&fakeAutoUpdateBranchLister{})
	agg.EnableAutoMerge(armedStore("forgejo/alrayyes/a#1"))
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1"}, src.updatedBranches())
}

// An explicit off has to survive refreshes, or auto-merge would turn the
// update straight back on.
func TestAggregator_Refresh_KeepsAnOffChoiceWhileAutoMergeIsOn(t *testing.T) {
	t.Parallel()
	pr := behindUnderAutoMerge()
	pr.Behind, pr.BaseRequiresUpToDate = false, nil
	lister := &fakeAutoUpdateBranchLister{overrides: map[string]bool{"github/alrayyes/a#1": false}}

	agg := dashboard.NewAggregator([]dashboard.Source{sourceWithPR(pr)})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, lister.forgotten)
}

// A Forgejo pull request whose timeline hasn't been read may have a merge
// scheduled on the forge, so the off choice can't be called stale yet.
func TestAggregator_Refresh_KeepsAnOffChoiceWhileAutoMergeIsUnknown(t *testing.T) {
	t.Parallel()
	pr := behindUnderAutoMerge()
	pr.Forge, pr.AutoMergeEnabled = dashboard.ForgeForgejo, nil
	lister := &fakeAutoUpdateBranchLister{overrides: map[string]bool{"forgejo/alrayyes/a#1": false}}

	agg := dashboard.NewAggregator([]dashboard.Source{sourceWithPR(pr)})
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())

	assert.Empty(t, lister.forgotten)
}
