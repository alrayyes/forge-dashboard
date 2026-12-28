package dashboard_test

import (
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// manualUpdate replays the order of #8699: the owner presses Update branch,
// the forge accepts it, and auto-update is switched on before the new head
// arrives.
func manualUpdate(t *testing.T) (*dashboard.Aggregator, *refusingUpdater, *fakeClock) {
	t.Helper()

	stamp := time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC)
	src := &refusingUpdater{behind: true, updatedAt: stamp, head: "old"}
	clock := newActivityClock()
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(clock.now))
	agg.Refresh(t.Context())

	agg.RecordUpdateRequest(dashboard.ForgeGitHub, "alrayyes/a", 1)
	// The forge now counts the branch as up to date, so a second call fails.
	src.err = &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errors.New("already up to date")}
	src.set(true, stamp.Add(time.Second))
	agg.EnableAutoUpdateBranch(&fakeAutoUpdateBranchLister{enabled: map[string]struct{}{"github/alrayyes/a": {}}})

	return agg, src, clock
}

func TestAggregator_AutoUpdateBranch_LeavesAManualUpdateToLand(t *testing.T) {
	t.Parallel()

	t.Run("no second call, and no failure, while the snapshot still says behind", func(t *testing.T) {
		t.Parallel()
		agg, src, _ := manualUpdate(t)

		refresh(t, agg, 3)

		assert.Equal(t, 0, src.callCount())
		require.Len(t, agg.Get().PullRequests, 1)
		assert.Nil(t, agg.Get().PullRequests[0].AutoUpdateFailure)
	})

	t.Run("behind again after the new head arrived is updated", func(t *testing.T) {
		t.Parallel()
		agg, src, _ := manualUpdate(t)
		src.setHead("new")

		refresh(t, agg, 1)

		assert.Equal(t, 1, src.callCount())
	})

	t.Run("an update that never lands stops holding once it expires", func(t *testing.T) {
		t.Parallel()
		agg, src, clock := manualUpdate(t)
		clock.advance(6 * time.Minute)

		refresh(t, agg, 1)

		assert.Equal(t, 1, src.callCount())
	})
}
