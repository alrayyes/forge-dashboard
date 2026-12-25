package dashboard_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A person can retry a failed automatic update without waiting out its wait.

func retry(t *testing.T, agg *dashboard.Aggregator) bool {
	t.Helper()

	return agg.RetryAutoUpdate(context.WithoutCancel(t.Context()), dashboard.ForgeGitHub, "alrayyes/a", 1)
}

func TestAggregator_RetryAutoUpdate_TriesAgainAtOnceAndDropsTheFailure(t *testing.T) {
	t.Parallel()
	src := refusing(conflictRefusal())
	agg, _ := refreshedOnce(t, src)

	require.True(t, retry(t, agg))

	require.Eventually(t, func() bool { return agg.Get().PullRequests[0].AutoUpdateFailure == nil }, time.Second, time.Millisecond)
	assert.Len(t, src.updatedBranches(), 2)
}

func TestAggregator_RetryAutoUpdate_ARefusedRetryCarriesTheNewReason(t *testing.T) {
	t.Parallel()
	src := refusing(conflictRefusal(), errors.New("timeout"))
	agg, first := refreshedOnce(t, src)

	require.True(t, retry(t, agg))

	require.Eventually(t, func() bool {
		f := agg.Get().PullRequests[0].AutoUpdateFailure

		return f != nil && f.Reason != first.AutoUpdateFailure.Reason
	}, time.Second, time.Millisecond)
}

func TestAggregator_RetryAutoUpdate_NothingFailed_SendsNothing(t *testing.T) {
	t.Parallel()
	src := refusing()
	agg, _ := refreshedOnce(t, src)

	assert.False(t, retry(t, agg))
	assert.Len(t, src.updatedBranches(), 1)
}

func TestAggregator_RetryAutoUpdate_UnknownPullRequest_SendsNothing(t *testing.T) {
	t.Parallel()
	src := refusing(conflictRefusal())
	agg, _ := refreshedOnce(t, src)

	assert.False(t, agg.RetryAutoUpdate(t.Context(), dashboard.ForgeGitHub, "alrayyes/a", 99))
}

// The server records no failure for a rebase it asks a bot for.
func TestAggregator_RetryAutoUpdate_ABotRebaseRequestHasNoFailure(t *testing.T) {
	t.Parallel()
	pr := behindUnderAutoMerge()
	pr.Author = "dependabot"
	src := &fakeCommenterAndUpdaterSource{fakeBranchUpdaterSource: *sourceWithPR(pr), commentErr: errors.New("refused")}
	agg, got := refreshedOnce(t, src)

	require.NotEmpty(t, src.comments(), "the bot was asked")
	assert.Nil(t, got.AutoUpdateFailure)
	assert.False(t, retry(t, agg))
}
