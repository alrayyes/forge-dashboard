package settings_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// countingMilestoneSource is a forge with two repositories, whose milestones it
// counts the reads of.
type countingMilestoneSource struct {
	forge dashboard.Forge
	mu    sync.Mutex
	reads map[string]int
	fail  bool
	// block, when set, holds every read until it is closed.
	block chan struct{}
}

func newCountingMilestoneSource(forge dashboard.Forge) *countingMilestoneSource {
	return &countingMilestoneSource{forge: forge, reads: map[string]int{}}
}

func (s *countingMilestoneSource) Forge() dashboard.Forge { return s.forge }

func (s *countingMilestoneSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: s.forge, Reachable: true, RepoCount: 2},
		Repos: []dashboard.Repo{
			{Forge: s.forge, FullName: "o/a"},
			{Forge: s.forge, FullName: "o/b"},
		},
	}
}

func (s *countingMilestoneSource) ReadsMilestones() bool { return true }

func (s *countingMilestoneSource) ListMilestones(_ context.Context, owner, name string) ([]dashboard.RepoMilestone, error) {
	s.mu.Lock()
	s.reads[owner+"/"+name]++
	block := s.block
	s.mu.Unlock()
	if block != nil {
		<-block
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.fail {
		return nil, assert.AnError
	}

	return []dashboard.RepoMilestone{{
		Forge: s.forge, Repo: owner + "/" + name, Number: 1, Title: "v1", State: dashboard.MilestoneClosed,
		ClosedCount: 4, URL: "https://x.test/1", UpdatedAt: time.Date(2026, 5, 1, 0, 0, 0, 0, time.UTC),
	}}, nil
}

func (s *countingMilestoneSource) readsOf(repo string) int {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.reads[repo]
}

func backfillOf(t *testing.T, source *countingMilestoneSource) (*dashboard.Aggregator, *settings.Store) {
	t.Helper()
	store := newTestStore(t)
	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(t.Context())

	return agg, store
}

// A repository is read once. What the forge says is stored, and a milestone
// with nothing open keeps its closed count.
func TestMilestoneBackfill_ReadsEachRepositoryOnce(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeGitHub)
	agg, store := backfillOf(t, source)

	unread, _ := agg.BackfillMilestones(t.Context(), store)
	again, _ := agg.BackfillMilestones(t.Context(), store)

	assert.Zero(t, unread)
	assert.Zero(t, again)
	assert.Equal(t, 1, source.readsOf("o/a"))
	assert.Equal(t, 1, source.readsOf("o/b"))
	got, err := store.Milestones(t.Context())
	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, 4, got[0].ClosedCount)
	assert.Zero(t, got[0].OpenCount)
}

// A repository marked stale is read again once its last read is a minute old,
// and not before, so a burst of issue events costs one read.
func TestMilestoneBackfill_StaleIsReadAgainAfterTheGap(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeGitHub)
	agg, store := backfillOf(t, source)
	agg.BackfillMilestones(t.Context(), store)
	require.NoError(t, store.MarkMilestonesStale(t.Context(), dashboard.ForgeGitHub, "o/a"))

	_, waiting := agg.BackfillMilestones(t.Context(), store)

	assert.True(t, waiting, "a pass asks to come back for it")
	assert.Equal(t, 1, source.readsOf("o/a"))

	// Its last read was two minutes ago.
	require.NoError(t, store.StartMilestoneRead(t.Context(), dashboard.ForgeGitHub, "o/a"))
	require.NoError(t, store.SaveMilestoneRead(t.Context(), dashboard.ForgeGitHub, "o/a", nil, time.Now().Add(-2*time.Minute)))
	require.NoError(t, store.MarkMilestonesStale(t.Context(), dashboard.ForgeGitHub, "o/a"))

	_, waiting = agg.BackfillMilestones(t.Context(), store)

	assert.False(t, waiting)
	assert.Equal(t, 2, source.readsOf("o/a"))
	assert.Equal(t, 1, source.readsOf("o/b"))
}

// Forgejo sends no webhook for a milestone itself, so each of its repositories
// is read again once its list is an hour old. GitHub's is not.
func TestMilestoneBackfill_ForgejoIsReadAgainEachHour(t *testing.T) {
	t.Parallel()
	for forge, want := range map[dashboard.Forge]int{dashboard.ForgeForgejo: 2, dashboard.ForgeGitHub: 1} {
		t.Run(string(forge), func(t *testing.T) {
			t.Parallel()
			source := newCountingMilestoneSource(forge)
			agg, store := backfillOf(t, source)
			agg.BackfillMilestones(t.Context(), store)
			require.NoError(t, store.StartMilestoneRead(t.Context(), forge, "o/a"))
			require.NoError(t, store.SaveMilestoneRead(t.Context(), forge, "o/a", nil, time.Now().Add(-61*time.Minute)))

			agg.BackfillMilestones(t.Context(), store)

			assert.Equal(t, want, source.readsOf("o/a"))
			assert.Equal(t, 1, source.readsOf("o/b"))
		})
	}
}

// A read that fails is tried again, and what was stored stays meanwhile.
func TestMilestoneBackfill_AFailedReadIsRetried(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeGitHub)
	agg, store := backfillOf(t, source)
	source.fail = true

	unread, _ := agg.BackfillMilestones(t.Context(), store)

	assert.Equal(t, 2, unread)
	reads, err := store.MilestoneReads(t.Context())
	require.NoError(t, err)
	require.Len(t, reads, 2)
	assert.True(t, reads[0].Failed)

	source.fail = false
	unread, _ = agg.BackfillMilestones(t.Context(), store)

	assert.Zero(t, unread)
}
