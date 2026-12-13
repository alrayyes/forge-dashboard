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

// workflowSource refuses the update and, asked about the pull request, says
// whether it changes workflow files.
type workflowSource struct {
	*refusingSource

	changesWorkflows bool
	reads            int
}

func (w *workflowSource) ReadPullRequestState(context.Context, string, string, int) (dashboard.PullRequestState, error) {
	w.reads++

	return dashboard.PullRequestState{Behind: true, ChangesWorkflows: w.changesWorkflows}, nil
}

func permissionRefusal() error {
	return &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: errors.New("resource not accessible by integration")}
}

func TestAggregator_Refresh_NamesTheWorkflowsPermissionARefusalNeeds(t *testing.T) {
	t.Parallel()

	_, pr := refreshedOnce(t, &workflowSource{refusingSource: refusing(permissionRefusal()), changesWorkflows: true})

	require.NotNil(t, pr.AutoUpdateFailure)
	assert.Contains(t, pr.AutoUpdateFailure.Reason, "Workflows permission")
}

func TestAggregator_Refresh_APermissionRefusalElsewhereDoesNotBlameWorkflows(t *testing.T) {
	t.Parallel()

	_, pr := refreshedOnce(t, &workflowSource{refusingSource: refusing(permissionRefusal())})

	require.NotNil(t, pr.AutoUpdateFailure)
	assert.NotContains(t, pr.AutoUpdateFailure.Reason, "Workflows")
}

func TestAggregator_Refresh_ReadsNothingExtraForOtherFailures(t *testing.T) {
	t.Parallel()
	src := &workflowSource{refusingSource: refusing(conflictRefusal()), changesWorkflows: true}

	refreshedOnce(t, src)

	assert.Zero(t, src.reads)
}

// A permission the connection lacks won't appear between two refreshes.
func TestAggregator_Refresh_APermissionRefusalWaitsAsLongAsAConflict(t *testing.T) {
	t.Parallel()

	_, pr := refreshedOnce(t, refusing(permissionRefusal()))

	require.NotNil(t, pr.AutoUpdateFailure)
	assert.Equal(t, time.Hour, pr.AutoUpdateFailure.RetryAt.Sub(pr.AutoUpdateFailure.FailedAt))
}

func TestAggregator_Refresh_ARefusedSignInSaysToSignInAgain(t *testing.T) {
	t.Parallel()

	_, pr := refreshedOnce(t, refusing(&dashboard.ClientError{Kind: dashboard.ForgeErrorSigninExpired, Err: errors.New("invalid_grant"), TokenNotRenewed: true}))

	require.NotNil(t, pr.AutoUpdateFailure)
	assert.Equal(t, dashboard.HumanizeForgeError(dashboard.ForgeErrorSigninExpired), pr.AutoUpdateFailure.Reason)
}

// Nothing was asked of the forge, so it has not refused the update.
func TestAggregator_Refresh_ATokenThatCouldNotBeRenewedIsNotARefusedUpdate(t *testing.T) {
	t.Parallel()
	wait := func(err error) time.Duration {
		_, pr := refreshedOnce(t, refusing(err))
		require.NotNil(t, pr.AutoUpdateFailure)

		return pr.AutoUpdateFailure.RetryAt.Sub(pr.AutoUpdateFailure.FailedAt).Round(time.Second)
	}

	got := wait(&dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: errors.New("invalid_client"), TokenNotRenewed: true})

	assert.Equal(t, wait(errors.New("timeout")), got)
}
