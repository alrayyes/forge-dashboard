package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func queuePlaced(state dashboard.MergeQueueState) dashboard.PullRequest {
	return dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, MergeQueue: true, Behind: true,
		CI: dashboard.CISuccess, MergeStatus: dashboard.MergeBlocked,
		MergeQueuePlace: &dashboard.MergeQueuePlace{State: state},
	}
}

func namesAndPrimary(actions []dashboard.ActionAvailability) (names, primary []dashboard.ActionName) {
	for _, a := range actions {
		names = append(names, a.Action)
		if a.Primary {
			primary = append(primary, a.Action)
		}
	}

	return names, primary
}

func TestAllowedActions_InTheMergeQueue(t *testing.T) {
	t.Parallel()

	names, primary := namesAndPrimary(dashboard.AllowedActions(queuePlaced(dashboard.MergeQueueQueued), nil))

	assert.Equal(t, []dashboard.ActionName{dashboard.ActionClose}, names)
	assert.Empty(t, primary)
}

func TestAllowedActions_DroppedFromTheMergeQueue(t *testing.T) {
	t.Parallel()

	pr := queuePlaced(dashboard.MergeQueueDropped)
	pr.CI = dashboard.CIFailure

	names, primary := namesAndPrimary(dashboard.AllowedActions(pr, nil))

	assert.NotContains(t, names, dashboard.ActionMerge)
	assert.NotContains(t, names, dashboard.ActionAutoMerge)
	assert.Contains(t, names, dashboard.ActionUpdateBranch, "a new commit is what clears it")
	assert.Empty(t, primary)
}

func TestAutoMergeBlock_MergeQueuePlace(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		state dashboard.MergeQueueState
		want  string
	}{
		{dashboard.MergeQueueQueued, "Already in the merge queue."},
		{dashboard.MergeQueueDropped, "Dropped from the merge queue. Open it on GitHub."},
	} {
		refusal, blocked := dashboard.AutoMergeBlock(queuePlaced(tc.state))

		assert.True(t, blocked)
		assert.Equal(t, tc.want, refusal.Message)
	}
}
