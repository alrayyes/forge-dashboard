package dashboard_test

import (
	"context"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// lateStampSource is a ctxSource that can hold a failed late read in the step
// before it takes the aggregator's lock, where it has already read the clock,
// and that answers a one-repo refresh.
type lateStampSource struct {
	*ctxSource
	mu      sync.Mutex
	entered chan struct{}
	release chan struct{}
}

func (s *lateStampSource) pauseNext() (<-chan struct{}, func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entered, released := make(chan struct{}), make(chan struct{})
	s.entered, s.release = entered, released

	return entered, func() { close(released) }
}

func (s *lateStampSource) ProviderStatus(context.Context) *dashboard.ProviderStatus {
	s.mu.Lock()
	entered, release := s.entered, s.release
	s.entered, s.release = nil, nil
	s.mu.Unlock()
	if entered != nil {
		close(entered)
		<-release
	}

	return nil
}

func (s *lateStampSource) FetchRepo(context.Context, string, string, string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	return []dashboard.PullRequest{{Forge: s.Forge(), Repo: "o/r", Number: 10}}, nil, nil
}

// A late read that settles after a webhook's refresh is not dated before it:
// the stream drops a snapshot older than the newest it has sent, so every open
// stream would otherwise miss the late read.
func TestAggregator_ALateReadSettlingAfterAWebhook_IsNotDatedBeforeIt(t *testing.T) {
	t.Parallel()
	src := &lateStampSource{ctxSource: newCtxSource()}
	f := lateFixture{src: src.ctxSource, timers: newFakeTimers()}
	f.agg = dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(f.timers.Now),
		dashboard.WithFetchDeadline(lateScheduledDeadline, f.timers.After), dashboard.WithUserFetchDeadline(lateUserDeadline))
	f.agg.Refresh(t.Context())
	f.src.slow.Store(true)
	f.giveUp(t, func() { f.agg.Refresh(t.Context()) })
	updates, unsubscribe := f.agg.Subscribe()
	t.Cleanup(unsubscribe)

	stampBefore := f.agg.Get().GeneratedAt
	entered, release := src.pauseNext()
	f.src.answer <- failedRead(dashboard.ForgeErrorUnreachable)
	<-entered
	require.True(t, f.agg.RefreshRepo(t.Context(), dashboard.ForgeForgejo, "o", "r", "o/r"))
	webhookAt := f.agg.Get().GeneratedAt
	require.True(t, webhookAt.After(stampBefore), "the webhook's refresh ran")
	for len(updates) > 0 {
		<-updates
	}
	release()
	last := <-updates
	assert.False(t, last.GeneratedAt.Before(webhookAt), "the late read is not older than the webhook's snapshot")
	assert.False(t, f.agg.Get().GeneratedAt.Before(webhookAt))
}
