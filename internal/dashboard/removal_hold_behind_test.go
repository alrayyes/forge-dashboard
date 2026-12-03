package dashboard_test

import (
	"context"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// While a read of a forge is left behind, no other read ends a removal hold
// early by not listing the pull request, even one begun since the removal.

// relistingSource is a ctxSource whose repository read lists #10 once listed is
// set, and nothing before that.
type relistingSource struct {
	*ctxSource

	listed atomic.Bool
}

func (s *relistingSource) FetchRepo(context.Context, string, string, string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	if !s.listed.Load() {
		return nil, nil, nil
	}

	return s.rows(10).PullRequests, nil, nil
}

// newMergedThenLeftBehind has merged #10 and then left a read begun after the
// merge behind.
func newMergedThenLeftBehind(t *testing.T) (lateFixture, *relistingSource) {
	t.Helper()

	f := lateFixture{src: newCtxSource(), timers: newFakeTimers()}
	src := &relistingSource{ctxSource: f.src}
	f.agg = dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithClock(f.timers.Now),
		dashboard.WithFetchDeadline(lateScheduledDeadline, f.timers.After),
		dashboard.WithUserFetchDeadline(lateUserDeadline))
	f.agg.Refresh(t.Context())
	f.agg.MarkSettled(dashboard.ForgeForgejo, "o/r", 10)
	f.src.slow.Store(true)
	f.giveUp(t, func() { f.agg.Refresh(t.Context()) })

	return f, src
}

func (f lateFixture) readRepo(t *testing.T) {
	t.Helper()

	require.True(t, f.agg.RefreshRepo(t.Context(), dashboard.ForgeForgejo, "o", "r", "o/r"))
}

func TestAggregator_AScopedReadEndsNoHoldWhileAReadIsLeftBehind(t *testing.T) {
	t.Parallel()
	f, src := newMergedThenLeftBehind(t)

	f.readRepo(t) // lists nothing
	src.listed.Store(true)
	f.readRepo(t)

	assert.Empty(t, numbers(f.agg.Get()))
}

// This pins what happens today, not an intended rule: neither the spec nor
// docs/webhooks.md asks for it, and #5554 is to decide it. The late read is
// still marked as left behind while it is put on the board, so it names itself
// and ends no hold early.
func TestAggregator_ALateReadEndsNoHoldEarly(t *testing.T) {
	t.Parallel()
	f, src := newMergedThenLeftBehind(t)

	f.src.answer <- f.src.rows(11)
	f.shows(t, hasLateRow)
	src.listed.Store(true)
	f.readRepo(t)

	assert.Empty(t, numbers(f.agg.Get()))
}
