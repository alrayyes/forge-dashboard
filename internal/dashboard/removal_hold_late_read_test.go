package dashboard_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A read left behind that began after a merge ends the removal's hold like any
// other read, unless another read of its forge is still behind (#5554).

// stillListingSource is hookedAckSource whose repository read lists #10 and the
// merged #12, so the board shows #12 after such a read only if nothing holds it
// off.
type stillListingSource struct{ *hookedAckSource }

func (s stillListingSource) FetchRepo(context.Context, string, string, string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	return s.rows(10, 12).PullRequests, nil, nil
}

// heldLateRead is a read begun after #12 was merged that has answered, without
// listing it, and is held on its way to the board until land is called.
type heldLateRead struct {
	lateFixture

	land func()
}

func newHeldLateRead(t *testing.T) heldLateRead {
	t.Helper()

	f := lateFixture{src: newCtxSource(), timers: newFakeTimers()}
	src := stillListingSource{&hookedAckSource{ctxSource: f.src}}
	f.agg = dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithClock(f.timers.Now),
		dashboard.WithFetchDeadline(lateScheduledDeadline, f.timers.After),
		dashboard.WithUserFetchDeadline(lateUserDeadline))
	f.agg.Refresh(t.Context())
	f.agg.MarkSettled(dashboard.ForgeForgejo, "o/r", 12)
	f.src.slow.Store(true)
	f.giveUp(t, func() { f.agg.Refresh(t.Context()) })

	requestRebase(f)
	asked, release := make(chan struct{}), make(chan struct{})
	hold := func() {
		close(asked)
		<-release
	}
	src.onAck.Store(&hold)
	f.src.answer <- f.src.rows(10, 11)
	select {
	case <-asked:
	case <-time.After(10 * time.Second):
		t.Fatal("the late read asked for no acknowledgement")
	}

	return heldLateRead{lateFixture: f, land: func() {
		close(release)
		f.shows(t, hasLateRow)
	}}
}

func (f lateFixture) afterRepoRead(t *testing.T) []int {
	t.Helper()

	require.True(t, f.agg.RefreshRepo(t.Context(), dashboard.ForgeForgejo, "o", "r", "o/r"))

	return numbers(f.agg.Get())
}

func TestAggregator_ALateReadBegunAfterAMergeEndsItsHold(t *testing.T) {
	t.Parallel()

	t.Run("with no other read", func(t *testing.T) {
		t.Parallel()
		f := newHeldLateRead(t)

		f.land()

		assert.Equal(t, []int{10, 12}, f.afterRepoRead(t))
	})

	t.Run("replaced by a newer pass still waiting", func(t *testing.T) {
		t.Parallel()
		f := newHeldLateRead(t)
		done := f.start(t, func() { f.agg.Refresh(t.Context()) })

		f.land()

		assert.Equal(t, []int{10, 12}, f.afterRepoRead(t))
		f.src.answer <- f.src.rows()
		<-done
	})
}

func TestAggregator_ALateReadKeepsTheHoldWhileANewerReadIsBehind(t *testing.T) {
	t.Parallel()
	f := newHeldLateRead(t)
	f.giveUp(t, func() { f.agg.Refresh(t.Context()) })

	f.land()

	assert.Equal(t, []int{10}, f.afterRepoRead(t))
}
