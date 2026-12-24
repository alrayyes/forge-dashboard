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

// The Milestones overview asks for a Forgejo repository's list to be read
// again when its last read is older than the bound, since Forgejo sends no
// webhook for a milestone being closed. The bound is inclusive: a list exactly
// that old is read.
func TestMilestoneReread_ReadsAForgejoListOnlyOnceItIsOldEnough(t *testing.T) {
	t.Parallel()
	readAt := time.Date(2026, 12, 24, 9, 0, 0, 0, time.UTC)
	bound := dashboard.ForgejoMilestoneViewMaxAge
	for name, tc := range map[string]struct {
		age  time.Duration
		want int
	}{
		"just under the bound": {bound - time.Second, 1},
		"at the bound":         {bound, 2},
		"past the bound":       {bound + time.Second, 2},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := newCountingMilestoneSource(dashboard.ForgeForgejo)
			now := readAt.Add(tc.age)
			store := newTestStore(t)
			agg := dashboard.NewAggregator([]dashboard.Source{source}, dashboard.WithClock(func() time.Time { return now }))
			agg.Refresh(t.Context())
			for _, repo := range []string{"o/a", "o/b"} {
				require.NoError(t, store.StartMilestoneRead(t.Context(), dashboard.ForgeForgejo, repo))
				require.NoError(t, store.SaveMilestoneRead(t.Context(), dashboard.ForgeForgejo, repo, nil, readAt))
			}

			read := agg.RereadMilestonesOlderThan(t.Context(), store, dashboard.ForgeForgejo, bound)

			assert.Equal(t, tc.want-1, source.readsOf("o/a"), "a repository is read once more, or not at all")
			assert.Equal(t, 2*(tc.want-1), read)
			assert.Equal(t, tc.want-1, source.readsOf("o/b"))
		})
	}
}

// A repository never read is the backfill's to read, not this one's, and
// another forge's list is left alone.
func TestMilestoneReread_LeavesUnreadRepositoriesAndOtherForgesAlone(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeGitHub)
	agg, store := backfillOf(t, source)

	read := agg.RereadMilestonesOlderThan(t.Context(), store, dashboard.ForgeForgejo, 0)

	assert.Zero(t, read)
	assert.Zero(t, source.readsOf("o/a"))
}

func TestMilestoneReread_ShowsAClosedMilestoneOnTheNextRead(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeForgejo)
	agg, store := backfillOf(t, source)
	require.NoError(t, store.StartMilestoneRead(t.Context(), dashboard.ForgeForgejo, "o/a"))
	require.NoError(t, store.SaveMilestoneRead(t.Context(), dashboard.ForgeForgejo, "o/a", []dashboard.RepoMilestone{
		{Forge: dashboard.ForgeForgejo, Repo: "o/a", Number: 1, Title: "v1", State: dashboard.MilestoneOpen},
	}, time.Now().Add(-5*time.Minute)))

	agg.RereadMilestonesOlderThan(t.Context(), store, dashboard.ForgeForgejo, time.Minute)

	got, err := store.Milestones(t.Context())
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.MilestoneClosed, got[0].State)
}

// Overlapping visits share one read of a repository.
func TestMilestoneReread_OverlappingCallsShareOneRead(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeForgejo)
	agg, store := backfillOf(t, source)
	require.NoError(t, store.StartMilestoneRead(t.Context(), dashboard.ForgeForgejo, "o/a"))
	require.NoError(t, store.SaveMilestoneRead(t.Context(), dashboard.ForgeForgejo, "o/a", nil, time.Now().Add(-5*time.Minute)))
	source.block = make(chan struct{})

	var wg sync.WaitGroup
	for range 5 {
		wg.Go(func() { agg.RereadMilestonesOlderThan(t.Context(), store, dashboard.ForgeForgejo, time.Minute) })
	}
	require.Eventually(t, func() bool { return source.readsOf("o/a") >= 1 }, 5*time.Second, time.Millisecond)
	time.Sleep(50 * time.Millisecond)
	close(source.block)
	wg.Wait()

	assert.Equal(t, 1, source.readsOf("o/a"))
}

// listedThen runs then once the reads have been listed, before the caller sees
// the list.
type listedThen struct {
	*settings.Store
	then func()
}

func (s listedThen) MilestoneReads(ctx context.Context) ([]dashboard.MilestoneRead, error) {
	reads, err := s.Store.MilestoneReads(ctx)
	s.then()

	return reads, err //nolint:wrapcheck // passes the store's answer through
}

// A visit whose list predates another's finished read shares that read.
func TestMilestoneReread_AReadFinishedWhileListingIsShared(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeForgejo)
	agg, store := backfillOf(t, source)
	seedForgejoRead(t, store)
	late := listedThen{Store: store, then: func() {
		agg.RereadMilestonesOlderThan(t.Context(), store, dashboard.ForgeForgejo, time.Minute)
	}}

	agg.RereadMilestonesOlderThan(t.Context(), late, dashboard.ForgeForgejo, time.Minute)

	assert.Equal(t, 1, source.readsOf("o/a"))
}

func seedForgejoRead(t *testing.T, store interface {
	StartMilestoneRead(context.Context, dashboard.Forge, string) error
	SaveMilestoneRead(context.Context, dashboard.Forge, string, []dashboard.RepoMilestone, time.Time) error
},
) {
	t.Helper()
	require.NoError(t, store.StartMilestoneRead(t.Context(), dashboard.ForgeForgejo, "o/a"))
	require.NoError(t, store.SaveMilestoneRead(t.Context(), dashboard.ForgeForgejo, "o/a", []dashboard.RepoMilestone{
		{Forge: dashboard.ForgeForgejo, Repo: "o/a", Number: 1, Title: "v1", State: dashboard.MilestoneOpen},
	}, time.Now().Add(-5*time.Minute)))
}

// A forge that hangs costs a visit its deadline and no more. The visit answers
// from what is stored, and the read goes on without it.
func TestMilestoneReread_AHungForgeOnlyCostsTheDeadline(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeForgejo)
	agg, store := backfillOf(t, source)
	seedForgejoRead(t, store)
	source.block = make(chan struct{})
	t.Cleanup(func() { close(source.block) })
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()

	started := time.Now()
	read := agg.RereadMilestonesOlderThan(ctx, store, dashboard.ForgeForgejo, time.Minute)

	assert.Less(t, time.Since(started), 5*time.Second)
	assert.Zero(t, read)
	got, err := store.Milestones(t.Context())
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.MilestoneOpen, got[0].State)
}

// A read that errors leaves the stored list as it was, answers at once, and is
// not tried again by the next visit.
func TestMilestoneReread_AFailingReadKeepsTheStoredListAndBacksOff(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeForgejo)
	source.fail = true
	agg, store := backfillOf(t, source)
	seedForgejoRead(t, store)

	first := agg.RereadMilestonesOlderThan(t.Context(), store, dashboard.ForgeForgejo, time.Minute)
	second := agg.RereadMilestonesOlderThan(t.Context(), store, dashboard.ForgeForgejo, time.Minute)

	assert.Zero(t, first)
	assert.Zero(t, second)
	assert.Equal(t, 1, source.readsOf("o/a"), "the failure is not retried within the bound")
	got, err := store.Milestones(t.Context())
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.MilestoneOpen, got[0].State)
}

// Callers that share a failed read are told it failed.
func TestMilestoneReread_OverlappingCallsShareAFailure(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeForgejo)
	source.fail = true
	agg, store := backfillOf(t, source)
	seedForgejoRead(t, store)
	source.block = make(chan struct{})

	var mu sync.Mutex
	var total int
	var wg sync.WaitGroup
	for range 5 {
		wg.Go(func() {
			n := agg.RereadMilestonesOlderThan(t.Context(), store, dashboard.ForgeForgejo, 0)
			mu.Lock()
			total += n
			mu.Unlock()
		})
	}
	require.Eventually(t, func() bool { return source.readsOf("o/a") >= 1 }, 5*time.Second, time.Millisecond)
	time.Sleep(50 * time.Millisecond)
	close(source.block)
	wg.Wait()

	assert.Zero(t, total)
}

// heldForgejoSource is a Forgejo whose budget has nothing left until tomorrow.
type heldForgejoSource struct {
	*countingMilestoneSource
}

func (s heldForgejoSource) Fetch(ctx context.Context) dashboard.Result {
	res := s.countingMilestoneSource.Fetch(ctx)
	res.Health.RateLimitREST = &dashboard.RateLimit{Limit: 100, Remaining: 0, ResetsAt: time.Now().Add(24 * time.Hour)}

	return res
}

// A repository whose forge's budget is held is not asked.
func TestMilestoneReread_SkipsAForgeWhoseBudgetIsHeld(t *testing.T) {
	t.Parallel()
	source := newCountingMilestoneSource(dashboard.ForgeForgejo)
	store := newTestStore(t)
	agg := dashboard.NewAggregator([]dashboard.Source{heldForgejoSource{source}})
	agg.Refresh(t.Context())
	seedForgejoRead(t, store)

	read := agg.RereadMilestonesOlderThan(t.Context(), store, dashboard.ForgeForgejo, time.Minute)

	assert.Zero(t, read)
	assert.Zero(t, source.readsOf("o/a"))
}
