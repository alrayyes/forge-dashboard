package github_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The milestone issues read has to reach an installation through the
// composite, or the endpoint answers 400 on every GitHub App source.
func (a actingInstallation) GetMilestoneIssues(_ context.Context, _, _ string, _ int, _ dashboard.MilestoneIssueState, _ string, _ int) (dashboard.MilestoneIssuesRead, error) {
	return dashboard.MilestoneIssuesRead{Repo: a.id}, nil
}

func TestMulti_AMilestoneIssuesReadIsAnsweredByTheInstallationThatOwnsTheRepo(t *testing.T) {
	m := twoActing(t)

	var _ dashboard.MilestoneIssueReader = m

	read, err := m.GetMilestoneIssues(t.Context(), "acme", "b", 3, dashboard.MilestoneIssuesAll, "", 30)

	require.NoError(t, err)
	assert.Equal(t, "two", read.Repo)
}
