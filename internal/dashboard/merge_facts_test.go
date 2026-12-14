package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGenericSource_StampsTheRepoSMergeSettingsOnItsPullRequests(t *testing.T) {
	t.Parallel()

	client := &fakeForgeClient{
		repos: []dashboard.RepoRef{{
			FullName: "alrayyes/a", Owner: "alrayyes", Name: "a",
			MergeMethod: dashboard.MergeMethodSquash, MergeDeletesBranch: new(false),
		}},
		prsByRepo: map[string][]dashboard.PullRequest{"alrayyes/a": {{Number: 1}}},
	}
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 1)

	fetched := source.Fetch(t.Context()).PullRequests
	refetched, _, err := source.FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	for _, prs := range [][]dashboard.PullRequest{fetched, refetched} {
		require.Len(t, prs, 1)
		assert.Equal(t, dashboard.MergeMethodSquash, prs[0].MergeMethod)
		assert.Equal(t, new(false), prs[0].MergeDeletesBranch)
	}
}

func TestGenericSource_FetchRepo_LeavesMergeSettingsUnknownForARepoNeverListed(t *testing.T) {
	t.Parallel()

	client := &fakeForgeClient{prsByRepo: map[string][]dashboard.PullRequest{"alrayyes/a": {{Number: 1}}}}
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 1)

	prs, _, err := source.FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)

	require.Len(t, prs, 1)
	assert.Empty(t, prs[0].MergeMethod)
	assert.Nil(t, prs[0].MergeDeletesBranch)
}
