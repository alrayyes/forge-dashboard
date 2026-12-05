package dashboard_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// slowReader is a source whose read ignores cancellation, as a request already
// on the wire does: it answers once release is closed, whatever has happened to
// the aggregator that asked.
type slowReader struct {
	started chan struct{}
	release chan struct{}
}

func (s *slowReader) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *slowReader) Fetch(context.Context) dashboard.Result {
	close(s.started)
	<-s.release

	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r"}},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}},
	}
}

// A refresh that was running when its sources were replaced (the GitHub App
// changed) finishes its read, but what it read was read as the old app: it is
// not saved and not handed to anyone.
func TestService_ARefreshFinishingAfterItsSourcesWereReplacedWritesNothing(t *testing.T) {
	t.Parallel()

	cache := &memSnapshotCache{}
	old := &slowReader{started: make(chan struct{}), release: make(chan struct{})}
	m := dashboard.NewService(time.Hour)
	m.SetSnapshotCache(cache)
	t.Cleanup(m.Stop)

	m.Ensure(t.Context(), []dashboard.Source{old})
	<-old.started

	subscribed, unsubscribe, ok := m.Subscribe()
	require.True(t, ok)
	t.Cleanup(unsubscribe)

	m.Ensure(t.Context(), []dashboard.Source{&gatedSource{release: make(chan struct{}), health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub}}})
	close(old.release)

	assert.Never(t, func() bool {
		written, _ := cache.writes()

		return len(written) > 0
	}, 300*time.Millisecond, 10*time.Millisecond, "nothing the old app read is saved")

	select {
	case snap := <-subscribed:
		t.Fatalf("the old refresh published %d pull requests", len(snap.PullRequests))
	default:
	}
}
