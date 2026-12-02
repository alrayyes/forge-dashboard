package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A read begun before a merge may list the pull request whenever it lands, so
// the hold outlives the settle window while it runs, however many later reads
// land meanwhile. A read the pass still waits for counts, not only one it left
// behind.
func TestAggregator_AReadStillRunningKeepsTheHoldPastTheWindow(t *testing.T) {
	t.Parallel()

	src := &gatedFullFetchSource{fakeRepoRefresherSource: newFakeRepoRefresherSource()}
	src.setRepo("alrayyes/a", []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 78}})
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithSettleWindow(20*time.Millisecond))
	agg.Refresh(t.Context())

	// A full read lists the pull request, then waits.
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

	src.setRepo("alrayyes/a", nil)
	agg.MarkSettled(dashboard.ForgeGitHub, "alrayyes/a", 78)
	time.Sleep(60 * time.Millisecond)

	// A read begun since the merge, of another repo, lands past the window.
	src.setRepo("alrayyes/b", nil)
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "b", "alrayyes/b"))

	close(release)
	<-done
	assert.Empty(t, agg.Get().PullRequests)
}
