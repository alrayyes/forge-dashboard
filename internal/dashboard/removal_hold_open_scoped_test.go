package dashboard_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// gatedRepoSource answers a scoped read of one repo with what the forge says
// now, then holds the answer until released, so it comes back stale.
type gatedRepoSource struct {
	*fakeRepoRefresherSource
	mu      sync.Mutex
	repo    string
	started chan struct{}
	release chan struct{}
}

func (g *gatedRepoSource) gateRepo(repo string) (started, release chan struct{}) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.repo, g.started, g.release = repo, make(chan struct{}), make(chan struct{})

	return g.started, g.release
}

func (g *gatedRepoSource) FetchRepo(ctx context.Context, owner, name, fullName string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	prs, issues, err := g.fakeRepoRefresherSource.FetchRepo(ctx, owner, name, fullName)
	g.hold(fullName)

	return prs, issues, err
}

func (g *gatedRepoSource) hold(repo string) {
	g.mu.Lock()
	started, release := g.started, g.release
	if repo != g.repo {
		started, release = nil, nil
	} else {
		g.started, g.release = nil, nil
	}
	g.mu.Unlock()
	if started != nil {
		close(started)
		<-release
	}
}

func heldPastTheWindow(t *testing.T, read func(agg *dashboard.Aggregator)) {
	t.Helper()
	src := &gatedRepoSource{fakeRepoRefresherSource: newFakeRepoRefresherSource()}
	src.setRepo("alrayyes/a", []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 78}})
	src.setRepo("alrayyes/b", nil)
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithSettleWindow(time.Nanosecond))
	agg.Refresh(t.Context())
	require.Len(t, agg.Get().PullRequests, 1)

	// A read of the repo lists the pull request, then waits.
	started, release := src.gateRepo("alrayyes/a")
	done := make(chan struct{})
	go func() {
		defer close(done)
		read(agg)
	}()
	<-started

	agg.MarkSettled(dashboard.ForgeGitHub, "alrayyes/a", 78)

	// A read begun since the merge, of another repo, lands past the window.
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "b", "alrayyes/b"))

	close(release)
	<-done
	assert.Empty(t, agg.Get().PullRequests)
}

// A scoped refresh that began before a merge keeps the hold open past the
// window until it lands (#5308).
func TestAggregator_AScopedRefreshStillRunningKeepsTheHoldPastTheWindow(t *testing.T) {
	t.Parallel()

	heldPastTheWindow(t, func(agg *dashboard.Aggregator) {
		agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")
	})
}
