package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGenericSource_Fetch_CarriesEachRepoVisibilityToTheRepo(t *testing.T) {
	t.Parallel()

	client := &fakeForgeClient{
		repos: []dashboard.RepoRef{
			{FullName: "alrayyes/a", Owner: "alrayyes", Name: "a", Visibility: dashboard.VisibilityPublic},
			{FullName: "alrayyes/b", Owner: "alrayyes", Name: "b", Visibility: dashboard.VisibilityPrivate},
			{FullName: "alrayyes/c", Owner: "alrayyes", Name: "c", Visibility: dashboard.VisibilityInternal},
			{FullName: "alrayyes/d", Owner: "alrayyes", Name: "d"},
		},
	}
	result := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 4).Fetch(t.Context())

	require.Len(t, result.Repos, 4)
	got := map[string]dashboard.Visibility{}
	for _, r := range result.Repos {
		got[r.FullName] = r.Visibility
	}
	assert.Equal(t, map[string]dashboard.Visibility{
		"alrayyes/a": dashboard.VisibilityPublic,
		"alrayyes/b": dashboard.VisibilityPrivate,
		"alrayyes/c": dashboard.VisibilityInternal,
		"alrayyes/d": "",
	}, got)
}
