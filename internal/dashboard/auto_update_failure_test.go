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

// A branch the pass couldn't update says why it is still behind.

// refusingSource answers each UpdateBranch with the next of errs.
type refusingSource struct {
	*fakeBranchUpdaterSource

	errs []error
}

func (r *refusingSource) UpdateBranch(ctx context.Context, owner, name string, number int) (bool, error) {
	_, _ = r.fakeBranchUpdaterSource.UpdateBranch(ctx, owner, name, number)
	if len(r.errs) == 0 {
		return false, nil
	}
	err := r.errs[0]
	r.errs = r.errs[1:]

	return false, err
}

func refusing(errs ...error) *refusingSource {
	return &refusingSource{fakeBranchUpdaterSource: sourceWithPR(behindUnderAutoMerge()), errs: errs}
}

func refreshedOnce(t *testing.T, src dashboard.Source) (*dashboard.Aggregator, dashboard.PullRequest) {
	t.Helper()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.EnableAutoUpdateBranch(&fakeAutoUpdateBranchLister{})
	agg.Refresh(t.Context())
	prs := agg.Get().PullRequests
	require.Len(t, prs, 1)

	return agg, prs[0]
}

func conflictRefusal() error {
	return &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errors.New("merge conflict")}
}

func TestAggregator_Refresh_SaysWhyAnUpdateWasRefused(t *testing.T) {
	t.Parallel()

	_, pr := refreshedOnce(t, refusing(conflictRefusal()))

	require.NotNil(t, pr.AutoUpdateFailure)
	assert.Equal(t, dashboard.ForgeErrorConflict, pr.AutoUpdateFailure.Code)
}

func TestAggregator_Refresh_SaysWhenARefusedUpdateIsTriedAgain(t *testing.T) {
	t.Parallel()

	_, pr := refreshedOnce(t, refusing(errors.New("timeout")))

	require.NotNil(t, pr.AutoUpdateFailure)
	assert.True(t, pr.AutoUpdateFailure.RetryAt.After(pr.AutoUpdateFailure.FailedAt))
}

func TestAggregator_Refresh_RetriesARefusedUpdateOnceTheBaseMoves(t *testing.T) {
	t.Parallel()
	src := refusing(conflictRefusal())
	agg, _ := refreshedOnce(t, src)

	src.result.PullRequests[0].BaseSHA = "moved"
	agg.Refresh(t.Context())

	assert.Len(t, src.updatedBranches(), 2)
}

func TestAggregator_Refresh_DropsTheFailureOnceAnUpdateGoesThrough(t *testing.T) {
	t.Parallel()
	src := refusing(conflictRefusal())
	agg, _ := refreshedOnce(t, src)

	src.result.PullRequests[0].BaseSHA = "moved"
	agg.Refresh(t.Context())

	assert.Nil(t, agg.Get().PullRequests[0].AutoUpdateFailure)
}

// A rate limit or a refused credential isn't about the base, so a push to it
// mustn't cut the wait short.
func TestAggregator_Refresh_AMovedBaseKeepsTheWaitForOtherFailures(t *testing.T) {
	t.Parallel()
	src := refusing(&dashboard.ClientError{Kind: dashboard.ForgeErrorRateLimited})
	agg, _ := refreshedOnce(t, src)

	src.result.PullRequests[0].BaseSHA = "moved"
	agg.Refresh(t.Context())

	assert.Len(t, src.updated, 1)
}

func permissionRefusal() error {
	return &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: errors.New("resource not accessible by integration")}
}

// A permission the connection lacks won't appear between two refreshes.
func TestAggregator_Refresh_APermissionRefusalWaitsAsLongAsAConflict(t *testing.T) {
	t.Parallel()

	_, pr := refreshedOnce(t, refusing(permissionRefusal()))

	require.NotNil(t, pr.AutoUpdateFailure)
	assert.Equal(t, time.Hour, pr.AutoUpdateFailure.RetryAt.Sub(pr.AutoUpdateFailure.FailedAt))
}
