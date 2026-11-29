package dashboard_test

import (
	"errors"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Characterisation tests for #5243: what a one-repo read does to the snapshot
// today, so routing it through one apply path can be shown to change nothing.

func twoRepoBoard(t *testing.T) (*fakeRepoRefresherSource, *dashboard.Aggregator) {
	t.Helper()

	src := newFakeRepoRefresherSource()
	for number, repo := range map[int]string{1: "alrayyes/a", 2: "alrayyes/b"} {
		src.setRepo(repo, []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: repo, Number: number}})
		src.issues[repo] = []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: repo, Number: number + 10}}
	}
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	require.Len(t, agg.Get().PullRequests, 2)
	require.Len(t, agg.Get().Issues, 2)

	return src, agg
}

func TestAggregator_RefreshRepo_AFailedReadChangesNothingAndTellsNobody(t *testing.T) {
	t.Parallel()

	src, agg := twoRepoBoard(t)
	before := agg.Get()
	ch, unsubscribe := agg.Subscribe()
	defer unsubscribe()
	// Anything waiting from before the read is not what the read told.
	for len(ch) > 0 {
		<-ch
	}
	src.setRepo("alrayyes/a", nil)
	src.failRepoFetches(errors.New("boom"))

	agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")

	assert.Equal(t, before, agg.Get())
	assert.Empty(t, ch, "a failed read has nothing to tell")
}

func TestAggregator_RefreshRepo_AnEmptyReadRemovesOnlyThatReposRows(t *testing.T) {
	t.Parallel()

	src, agg := twoRepoBoard(t)
	before := agg.Get()
	src.setRepo("alrayyes/a", nil)
	src.issues["alrayyes/a"] = nil

	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a"))

	after := agg.Get()
	require.Len(t, after.PullRequests, 1)
	assert.Equal(t, "alrayyes/b", after.PullRequests[0].Repo)
	require.Len(t, after.Issues, 1)
	assert.Equal(t, "alrayyes/b", after.Issues[0].Repo)
	assert.Equal(t, before.Repos, after.Repos, "the repo stays tracked")
	assert.Equal(t, before.Forges, after.Forges, "a one-repo read says nothing about the forge")
}
