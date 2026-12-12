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
