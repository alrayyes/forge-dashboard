package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func pullCurrent(agg *dashboard.Aggregator, readAt time.Time) bool {
	return agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, readAt)
}

// gapAggregator keeps one read of pull request 7 and one of a milestone page,
// both starting at the start of the clock.
func gapAggregator(t *testing.T, src *vouchingSource) (*dashboard.Aggregator, *time.Time) {
	t.Helper()

	agg, now := vouchingAggregator(t, src)
	agg.KeepMilestoneIssues(dashboard.ForgeGitHub, detailsRepo, milestonePage,
		agg.StartRead(dashboard.ForgeGitHub, detailsRepo, *now), detailsRead)

	return agg, now
}

// A hook seen broken and repaired again, with nobody asking in between, still
// lost whatever happened while it was broken.
func TestKeptReads_NotCurrentAfterAGapNobodyAskedAbout(t *testing.T) {
	t.Parallel()

	src := newVouchingSource()
	agg, now := gapAggregator(t, src)
	src.gap = now.Add(time.Second)
	*now = now.Add(2 * time.Second)

	assert.False(t, pullCurrent(agg, detailsRead))
	assert.False(t, milestoneCurrent(agg))
}

func TestKeptReads_CurrentAfterAGapThatEndedBeforeTheRead(t *testing.T) {
	t.Parallel()

	src := newVouchingSource()
	src.gap = time.Date(2026, 12, 9, 8, 0, 0, 0, time.UTC)
	agg, _ := gapAggregator(t, src)

	assert.True(t, pullCurrent(agg, detailsRead))
	assert.True(t, milestoneCurrent(agg))
}

// The webhooks have to work when the read starts, not only when it is saved.
func TestKeptReads_NotCurrentWhenTheHookWasBrokenAsTheReadStarted(t *testing.T) {
	t.Parallel()

	src := &vouchingSource{}
	agg, now := vouchingAggregator(t, src)
	start := agg.StartRead(dashboard.ForgeGitHub, detailsRepo, *now)
	src.hasWebhook, src.events = true, []string{"*"}
	agg.Refresh(t.Context())
	agg.KeepDetails(dashboard.ForgeGitHub, detailsRepo, 7, start, detailsRead)
	agg.KeepMilestoneIssues(dashboard.ForgeGitHub, detailsRepo, milestonePage, start, detailsRead)

	assert.False(t, pullCurrent(agg, detailsRead))
	assert.False(t, milestoneCurrent(agg))
}

// The forge can answer a read begun just after a delivery with what it held
// before it, so such a read isn't vouched for.
func TestKeptReads_NotCurrentWhenBegunRightAfterADelivery(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		after   time.Duration
		current bool
	}{
		"a second later":    {after: time.Second},
		"ten seconds later": {after: 10 * time.Second, current: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			agg, now := vouchingAggregator(t, newVouchingSource())
			deliver(agg, dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: dashboard.FactIssueChanged, Number: 7}}})
			*now = now.Add(tc.after)
			readAt := detailsRead.Add(tc.after)
			start := agg.StartRead(dashboard.ForgeGitHub, detailsRepo, *now)
			agg.KeepDetails(dashboard.ForgeGitHub, detailsRepo, 7, start, readAt)
			agg.KeepMilestoneIssues(dashboard.ForgeGitHub, detailsRepo, milestonePage, start, readAt)

			assert.Equal(t, tc.current, pullCurrent(agg, readAt))
			assert.Equal(t, tc.current,
				agg.MilestoneIssuesCurrent(dashboard.ForgeGitHub, detailsRepo, milestonePage, readAt))
		})
	}
}
