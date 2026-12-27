package dashboard_test

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const nothingToMergeMessage = "Nothing left to merge: the change is already on the base branch. Close this pull request."

func nothingToMergeError() error {
	return fmt.Errorf("%w: %w", dashboard.ErrNothingToMerge, &dashboard.ClientError{
		Kind: dashboard.ForgeErrorUpstream, UpstreamStatus: http.StatusInternalServerError, Err: assert.AnError,
	})
}

func TestClassifyActionRefusal_NothingToMerge(t *testing.T) {
	t.Parallel()

	got := dashboard.ClassifyActionRefusal(nothingToMergeError(), &dashboard.PullRequestState{})

	assert.Equal(t, dashboard.ActionAlreadyUpToDate, got.Code)
	assert.Equal(t, nothingToMergeMessage, got.Message)
}

func TestAutoMerge_NothingToMerge_StopsAndSaysSo(t *testing.T) {
	t.Parallel()

	store := armedStore(armedKey)
	pr := amPR(nil)
	agg, src := autoMergeAggregator(t, store, pr)
	src.mergeErr = nothingToMergeError()

	agg.Refresh(t.Context())

	failure, ok := agg.AutoMergeReport().Failures[armedKey]
	require.True(t, ok)
	status := dashboard.AutoMergeStatusOf(pr, &failure)
	assert.Equal(t, dashboard.AutoMergeStopped, status.State)
	assert.Equal(t, "Auto-merge stopped: nothing left to merge: the change is already on the base branch. Close this pull request.", status.Message)

	forever, _ := dashboard.MergeRetryAfterFailureForTest(nothingToMergeError())
	assert.True(t, forever, "no retry: it can never work")
}
