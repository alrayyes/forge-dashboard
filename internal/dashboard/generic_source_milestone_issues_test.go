package dashboard_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Forgejo's source is a GenericSource, so the milestone issues read has to be
// forwarded or the endpoint answers 400 for every Forgejo repository.
var _ dashboard.MilestoneIssueReader = (*dashboard.GenericSource)(nil)

type fakeMilestoneIssuesClient struct {
	fakeForgeClient
	number int
	state  dashboard.MilestoneIssueState
}

func (f *fakeMilestoneIssuesClient) GetMilestoneIssues(_ context.Context, owner, name string, number int, state dashboard.MilestoneIssueState, _ string, _ int) (dashboard.MilestoneIssuesRead, error) {
	f.number, f.state = number, state

	return dashboard.MilestoneIssuesRead{Repo: owner + "/" + name}, nil
}

func TestGenericSource_GetMilestoneIssues_DelegatesToClient(t *testing.T) {
	t.Parallel()

	client := &fakeMilestoneIssuesClient{}
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 4)

	read, err := source.GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesClosed, "", 30)

	require.NoError(t, err)
	assert.Equal(t, "alrayyes/a", read.Repo)
	assert.Equal(t, 3, client.number)
	assert.Equal(t, dashboard.MilestoneIssuesClosed, client.state)
}

func TestGenericSource_GetMilestoneIssues_UnsupportedClient(t *testing.T) {
	t.Parallel()

	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, &fakeForgeClient{}, 4)

	_, err := source.GetMilestoneIssues(t.Context(), "alrayyes", "a", 3, dashboard.MilestoneIssuesAll, "", 30)

	require.Error(t, err)
}
