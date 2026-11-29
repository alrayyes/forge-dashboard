package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A full refresh that began before a merge says nothing about whether the forge
// has stopped listing the pull request, so it must not end the hold: a later
// read lagging behind the forge would show it as open again (#5266).
func TestAggregator_AFullRefreshStartedBeforeARemovalKeepsTheHold(t *testing.T) {
	t.Parallel()

	src := &gatedFullFetchSource{fakeRepoRefresherSource: newFakeRepoRefresherSource()}
	src.setRepo("alrayyes/a", nil)
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	// The full refresh reads the repo before the pull request is opened.
	src.mu.Lock()
	src.started, src.release = make(chan struct{}), make(chan struct{})
	started, release := src.started, src.release
	src.mu.Unlock()
	done := make(chan struct{})
	go func() {
		defer close(done)
		agg.Refresh(t.Context())
	}()
	<-started

	// Opened and merged while that read is still out.
	src.setRepo("alrayyes/a", []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 78}})
	agg.MarkSettled(dashboard.ForgeGitHub, "alrayyes/a", 78)

	close(release)
	<-done

	// The forge still lists it for a moment.
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a"))
	assert.Empty(t, agg.Get().PullRequests)
}

// A read begun after the removal that no longer lists the pull request ends the
// hold, so one reopened on the forge shows again.
func TestAggregator_ARefreshStartedAfterARemovalEndsTheHold(t *testing.T) {
	t.Parallel()

	src := newFakeRepoRefresherSource()
	pr := []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 78}}
	src.setRepo("alrayyes/a", pr)
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	agg.MarkSettled(dashboard.ForgeGitHub, "alrayyes/a", 78)

	src.setRepo("alrayyes/a", nil)
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a"))

	src.setRepo("alrayyes/a", pr)
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a"))
	assert.Len(t, agg.Get().PullRequests, 1)
}
