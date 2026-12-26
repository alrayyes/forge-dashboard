package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// On a merge-queue branch a blocked or behind pull request can still be offered
// to the queue, so only a reason the board can see locks Merge.
func TestAllowedActions_MergeQueue(t *testing.T) {
	t.Parallel()

	queued := func(change func(*dashboard.PullRequest)) dashboard.PullRequest {
		pr := dashboard.PullRequest{
			Forge: dashboard.ForgeGitHub, MergeQueue: true,
			CI: dashboard.CISuccess, MergeStatus: dashboard.MergeBlocked,
		}
		change(&pr)

		return pr
	}
	cases := []struct {
		name   string
		change func(*dashboard.PullRequest)
		want   dashboard.ActionCode
	}{
		{"blocked by the queue rule alone", func(*dashboard.PullRequest) {}, ""},
		// GitHub's BEHIND state is read as an unknown merge status plus Behind.
		{"behind, which the queue handles", func(pr *dashboard.PullRequest) {
			pr.MergeStatus, pr.Behind = dashboard.MergeUnknown, true
		}, ""},
		{"merge state not computed yet", func(pr *dashboard.PullRequest) { pr.MergeStatus = dashboard.MergeUnknown }, dashboard.ActionStatusUnknown},
		{"approved", func(pr *dashboard.PullRequest) {
			pr.Review = &dashboard.ReviewState{Decision: dashboard.ReviewApproved}
		}, ""},
		{"review required", func(pr *dashboard.PullRequest) {
			pr.Review = &dashboard.ReviewState{Decision: dashboard.ReviewRequired}
		}, dashboard.ActionBlockedByProtection},
		{"changes requested", func(pr *dashboard.PullRequest) {
			pr.Review = &dashboard.ReviewState{Decision: dashboard.ReviewChangesRequested}
		}, dashboard.ActionBlockedByProtection},
		{"failing checks", func(pr *dashboard.PullRequest) { pr.CI = dashboard.CIFailure }, dashboard.ActionChecksFailing},
		{"pending checks", func(pr *dashboard.PullRequest) { pr.CI = dashboard.CIPending }, dashboard.ActionChecksPending},
		{"no queue", func(pr *dashboard.PullRequest) { pr.MergeQueue = false }, dashboard.ActionBlockedByProtection},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			for _, a := range dashboard.AllowedActions(queued(tc.change), nil) {
				if a.Action != dashboard.ActionMerge {
					continue
				}
				var got dashboard.ActionCode
				if a.Blocked != nil {
					got = a.Blocked.Code
				}
				assert.Equal(t, tc.want, got)
			}
		})
	}
}
