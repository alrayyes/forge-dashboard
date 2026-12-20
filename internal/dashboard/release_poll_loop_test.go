package dashboard_test

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"testing/synctest"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// failingReleases cancels its loop past limit, so a loop that stops waiting
// ends the test instead of hanging it.
type failingReleases struct {
	releaseSource

	limit  int
	cancel context.CancelFunc
}

func (s *failingReleases) ListReleases(ctx context.Context, owner, name string) ([]dashboard.PublishedRelease, error) {
	releases, err := s.releaseSource.ListReleases(ctx, owner, name)
	if s.reads > s.limit {
		s.cancel()
	}

	return releases, err
}

func TestRunReleaseBackfill_ManyFailingPassesKeepWaitingBetweenThem(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		source := &failingReleases{limit: 200, cancel: cancel}
		source.err = errors.New("boom")
		source.result = dashboard.Result{
			Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
			Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r"}},
		}
		agg := dashboard.NewAggregator([]dashboard.Source{source})
		agg.Refresh(ctx)
		store := &memoryReleases{reads: map[string]dashboard.ReleaseRead{}, saved: map[string][]dashboard.PublishedRelease{}}
		done := make(chan struct{})

		go func() {
			defer close(done)
			agg.RunReleaseBackfill(ctx, store, 5*time.Minute)
		}()
		time.Sleep(10 * time.Hour)
		cancel()
		<-done

		// One read after 0, 1, 3 and 7 minutes, then one every 5.
		assert.InDelta(t, 122, source.reads, 3)
	})
}

func TestBackfillReleases_GivesUpOnAForgeAfterThreeFailures(t *testing.T) {
	t.Parallel()

	source := &releaseSource{err: errors.New("boom")}
	repos := make([]dashboard.Repo, 5)
	for i := range repos {
		repos[i] = dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: fmt.Sprintf("o/r%d", i)}
	}
	source.result = dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: len(repos)},
		Repos:  repos,
	}
	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(t.Context())
	store := &memoryReleases{reads: map[string]dashboard.ReleaseRead{}, saved: map[string][]dashboard.PublishedRelease{}}

	unread := agg.BackfillReleases(t.Context(), store)

	assert.Equal(t, 3, source.reads)
	assert.Equal(t, 5, unread)
}
