package api

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAutoMergeStatus_OverdueOnTheForge(t *testing.T) {
	t.Parallel()

	on := true
	pr := dashboard.PullRequest{
		Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: 1,
		CI: dashboard.CISuccess, MergeStatus: dashboard.MergeMergeable,
		AutoMergeEnabled: &on, AutoMergeHeldBy: dashboard.AutoMergeHeldByForge,
	}
	b := boardSettings{autoMergeReport: dashboard.AutoMergeReport{Overdue: map[string]bool{"forgejo/o/r#1": true}}}

	got := b.autoMergeStatus(pr)

	require.NotNil(t, got)
	assert.Equal(t, dashboard.ActionForgeHasNotMerged, got.Code)
	assert.Contains(t, dashboard.AllowedActions(pr, nil), dashboard.ActionAvailability{Action: dashboard.ActionMerge, Primary: true})

	pr.AutoMergeHeldBy = dashboard.AutoMergeHeldByDashboard
	assert.Empty(t, b.autoMergeStatus(pr).Code)
}
