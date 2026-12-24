package dashboard

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A caller that came in before a failed run ended is told it failed, and
// doesn't start another run.
func TestSharedReads_ACallerThatEnteredBeforeAFailedRunEndedIsToldItFailed(t *testing.T) {
	t.Parallel()
	var g sharedReads
	entered := time.Now()
	require.False(t, g.do("k", entered, func() bool { return false }))

	ran := false
	got := g.do("k", entered, func() bool {
		ran = true

		return true
	})

	assert.False(t, got)
	assert.False(t, ran)
}

func TestSharedReads_ACallerThatEnteredBeforeASuccessfulRunEndedIsToldItWorked(t *testing.T) {
	t.Parallel()
	var g sharedReads
	entered := time.Now()
	require.True(t, g.do("k", entered, func() bool { return true }))

	assert.True(t, g.do("k", entered, func() bool { return false }))
}

type stubMilestoneStore struct {
	mu    sync.Mutex
	reads []MilestoneRead
}

func (s *stubMilestoneStore) Milestones(context.Context) ([]RepoMilestone, error) { return nil, nil }

func (s *stubMilestoneStore) MilestoneReads(context.Context) ([]MilestoneRead, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]MilestoneRead(nil), s.reads...), nil
}

func (s *stubMilestoneStore) StartMilestoneRead(context.Context, Forge, string) error { return nil }

func (s *stubMilestoneStore) SaveMilestoneRead(context.Context, Forge, string, []RepoMilestone, time.Time) error {
	return nil
}

func (s *stubMilestoneStore) FailMilestoneRead(context.Context, Forge, string) error { return nil }

// hangingMilestoneSource is a Forgejo whose milestone read ends only when its
// context does.
type hangingMilestoneSource struct {
	started chan struct{}
	ended   chan struct{}
}

func (hangingMilestoneSource) Forge() Forge { return ForgeForgejo }

func (hangingMilestoneSource) Fetch(context.Context) Result {
	return Result{
		Health: ForgeHealth{Forge: ForgeForgejo, Reachable: true, RepoCount: 1},
		Repos:  []Repo{{Forge: ForgeForgejo, FullName: "o/a"}},
	}
}

func (hangingMilestoneSource) ReadsMilestones() bool { return true }

func (s hangingMilestoneSource) ListMilestones(ctx context.Context, _, _ string) ([]RepoMilestone, error) {
	close(s.started)
	<-ctx.Done()
	close(s.ended)

	return nil, fmt.Errorf("read ended: %w", ctx.Err())
}

// A re-read that outlives its visit ends when the Aggregator is stopped, and
// the stop waits for it.
func TestRereadMilestones_EndsWhenTheAggregatorIsStopped(t *testing.T) {
	t.Parallel()
	source := hangingMilestoneSource{started: make(chan struct{}), ended: make(chan struct{})}
	agg := NewAggregator([]Source{source})
	agg.Refresh(t.Context())
	store := &stubMilestoneStore{reads: []MilestoneRead{{Forge: ForgeForgejo, Repo: "o/a", ReadAt: time.Now().Add(-time.Hour)}}}
	visit, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()

	agg.RereadMilestonesOlderThan(visit, store, ForgeForgejo, time.Minute)
	<-source.started
	select {
	case <-source.ended:
		require.Fail(t, "the read ended with its visit")
	default:
	}
	agg.work.close()
	agg.work.stop()
	waited := make(chan struct{})
	go func() { agg.work.wait(); close(waited) }()

	select {
	case <-waited:
	case <-time.After(5 * time.Second):
		require.Fail(t, "stopping did not end the read")
	}
	<-source.ended
}

func TestRereadMilestones_StartsNothingOnceStopped(t *testing.T) {
	t.Parallel()
	source := hangingMilestoneSource{started: make(chan struct{}), ended: make(chan struct{})}
	agg := NewAggregator([]Source{source})
	agg.Refresh(t.Context())
	store := &stubMilestoneStore{reads: []MilestoneRead{{Forge: ForgeForgejo, Repo: "o/a", ReadAt: time.Now().Add(-time.Hour)}}}
	agg.work.stop()

	assert.Zero(t, agg.RereadMilestonesOlderThan(t.Context(), store, ForgeForgejo, time.Minute))
	select {
	case <-source.started:
		require.Fail(t, "a read started after the stop")
	default:
	}
}
