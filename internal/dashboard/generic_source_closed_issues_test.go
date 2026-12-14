package dashboard_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// plainClient is a forge client with nothing beyond what GenericSource needs.
type plainClient struct{}

func (plainClient) ListRepos(context.Context) ([]dashboard.RepoRef, error) {
	return []dashboard.RepoRef{{FullName: "alrayyes/a", Owner: "alrayyes", Name: "a"}}, nil
}

func (plainClient) ListOpenPullRequests(context.Context, string, string, string) ([]dashboard.PullRequest, error) {
	return nil, nil
}

func (plainClient) ListOpenIssues(context.Context, string, string, string) ([]dashboard.Issue, error) {
	return nil, nil
}

// closedClient is a plainClient that can also read closed issues.
type closedClient struct{ plainClient }

func (closedClient) ReadClosedIssues(context.Context, []string, time.Time) ([]dashboard.ClosedIssue, error) {
	return []dashboard.ClosedIssue{{Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: 3}}, nil
}

func TestGenericSource_ReadClosedIssues_AsksTheClient(t *testing.T) {
	t.Parallel()

	src := dashboard.NewGenericSource(dashboard.ForgeForgejo, closedClient{}, 2)

	issues, err := src.ReadClosedIssues(t.Context(), []string{"alrayyes/a"}, time.Now())

	require.NoError(t, err)
	assert.Len(t, issues, 1)
}

func TestGenericSource_ReadsClosedIssues_WhenItsClientCan(t *testing.T) {
	t.Parallel()

	assert.True(t, dashboard.NewGenericSource(dashboard.ForgeForgejo, closedClient{}, 2).ReadsClosedIssues())
}

func TestGenericSource_ReadsClosedIssues_NotWhenItsClientCannot(t *testing.T) {
	t.Parallel()

	assert.False(t, dashboard.NewGenericSource(dashboard.ForgeForgejo, plainClient{}, 2).ReadsClosedIssues())
}

func TestAggregator_PollClosedIssues_SkipsASourceWhoseClientCannotRead(t *testing.T) {
	t.Parallel()

	src := dashboard.NewGenericSource(dashboard.ForgeForgejo, plainClient{}, 2)
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	var ledger dashboard.ClosedIssues

	agg.PollClosedIssues(t.Context(), &ledger)

	assert.False(t, ledger.IsFilling())
}
