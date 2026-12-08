package dashboard_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// partialListClient fails the repository list after its first page.
type partialListClient struct {
	fakeForgeClient
	partial bool
}

func (c *partialListClient) ListRepos(context.Context) ([]dashboard.RepoRef, error) {
	if c.partial {
		return c.repos[:1], &dashboard.PartialListError{Err: &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable}}
	}

	return c.repos, nil
}

func twoPageClient() *partialListClient {
	return &partialListClient{
		repos:     []dashboard.RepoRef{{FullName: "page1"}, {FullName: "page2"}},
		prsByRepo: map[string][]dashboard.PullRequest{"page1": {{Number: 1, Repo: "page1"}}, "page2": {{Number: 2, Repo: "page2"}}},
	}
}

func TestGenericSource_Fetch_ALaterListPageFailingStillReadsKnownRepos(t *testing.T) {
	t.Parallel()

	client := twoPageClient()
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 4)
	source.Fetch(t.Context())

	client.partial = true
	result := source.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, 2, result.Health.RepoCount)
	assert.Equal(t, map[string]int{"page1": 1, "page2": 2}, numbersByRepo(result.PullRequests))
}

func TestGenericSource_Fetch_APartialListWithNothingKnownFailsTheForge(t *testing.T) {
	t.Parallel()

	client := twoPageClient()
	client.partial = true
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 4)

	result := source.Fetch(t.Context())

	// A part of the list would drop the rows of every repository on a later page.
	assert.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.ForgeErrorUnreachable, result.Health.ErrorKind)
}
