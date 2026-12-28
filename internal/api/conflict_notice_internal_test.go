package api

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The row's box for an unconfirmed conflict travels beside status, which says
// something else while the forge can't be asked (#8934).
func TestPullRequestViews_CarryTheConflictNotice(t *testing.T) {
	t.Parallel()

	pr := dashboard.PullRequest{
		Forge: dashboard.ForgeForgejo, Repo: "a/b", Number: 1, Behind: true,
		MergeStatus: dashboard.MergeConflicting, ConflictConfirmed: new(false),
	}

	views, _, _ := boardSettings{}.pullRequestViews([]dashboard.PullRequest{pr}, boardView{})

	require.Len(t, views, 1)
	assert.Equal(t, dashboard.ConflictNotice(pr), views[0].ConflictNotice)
}
