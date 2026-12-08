package dashboard_test

import (
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func movedHeadErr() error {
	return fmt.Errorf("%w: %w", dashboard.ErrHeadMoved, &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: assert.AnError})
}

func TestClassifyActionRefusal_HeadMoved_HasItsOwnCode(t *testing.T) {
	t.Parallel()

	got := dashboard.ClassifyActionRefusal(movedHeadErr(), &dashboard.PullRequestState{})

	assert.Equal(t, dashboard.ActionHeadMoved, got.Code)
}

func TestClassifyActionRefusal_HeadMovedButAlreadyMerged_SaysMerged(t *testing.T) {
	t.Parallel()

	got := dashboard.ClassifyActionRefusal(movedHeadErr(), &dashboard.PullRequestState{Merged: true})

	assert.Equal(t, dashboard.ActionAlreadyMerged, got.Code)
}

func TestAutoMerge_MergesOnlyTheHeadWhoseChecksPassed(t *testing.T) {
	t.Parallel()
	agg, src := autoMergeAggregator(t, armedStore(armedKey), amPR(func(pr *dashboard.PullRequest) { pr.HeadSHA = "abc123" }))

	agg.Refresh(t.Context())

	assert.Equal(t, []string{"abc123"}, src.expectedHeads)
}

func TestAutoMerge_HeadMovedUnderIt_ShowsNoFailure(t *testing.T) {
	t.Parallel()
	agg, src := autoMergeAggregator(t, armedStore(armedKey), amPR(nil))
	src.mergeErr = movedHeadErr()

	agg.Refresh(t.Context())

	assert.Empty(t, agg.AutoMergeReport().Failures)
}
