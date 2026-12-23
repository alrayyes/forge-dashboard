package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A read that ran past its deadline and landed late is still a read: a reviewer
// it finds newly asked is announced (#8043).
func TestAggregator_ALateReadRecordsAReviewerNewlyAsked(t *testing.T) {
	t.Parallel()
	log := &reviewRequestLog{}
	f := newLateFixture(t, dashboard.WithReviewRequestRecorder(log))
	f.giveUp(t, func() { f.agg.Refresh(t.Context()) })
	require.Empty(t, log.requests())

	late := f.src.rows(10)
	late.PullRequests[0].RequestedReviewerLogins = []string{"ryan"}
	f.src.answer <- late

	require.Eventually(t, func() bool { return len(log.requests()) == 1 }, 10*time.Second, time.Millisecond)
	got := log.requests()[0]
	assert.Equal(t, 10, got.Number)
	assert.Equal(t, "ryan", got.Reviewer)
}

// Without a recorder a new reviewer is no reason to fail.
func TestAggregator_ANewReviewerWithNoRecorderIsIgnored(t *testing.T) {
	t.Parallel()
	src := newFakeRepoRefresherSource()
	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, false)})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, false, "ryan")})

	assert.NotPanics(t, func() { refreshScoped(t, agg) })
	assert.NotPanics(t, func() { agg.Refresh(t.Context()) })
}

// The recorder a Service was given reaches the Aggregator it builds.
func TestService_SetReviewRequestRecorder_ReachesTheAggregatorItBuilds(t *testing.T) {
	t.Parallel()
	log := &reviewRequestLog{}
	src := newFakeRepoRefresherSource()
	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, false)})
	svc := dashboard.NewService(time.Hour)
	t.Cleanup(svc.Stop)
	svc.SetReviewRequestRecorder(log)
	svc.Ensure(t.Context(), []dashboard.Source{src})
	require.Eventually(t, func() bool { return len(svc.Get().PullRequests) == 1 }, 5*time.Second, 5*time.Millisecond)

	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, false, "ryan")})
	require.True(t, svc.RefreshNow(t.Context()))

	require.Eventually(t, func() bool { return len(log.requests()) == 1 }, 5*time.Second, 5*time.Millisecond)
	assert.Equal(t, "ryan", log.requests()[0].Reviewer)
}
