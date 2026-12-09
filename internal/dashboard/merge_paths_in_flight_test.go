package dashboard_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// markerAutoMergeSource records whether the pull request was marked while the
// forge was asked to merge it.
type markerAutoMergeSource struct {
	fakeAutoMergeSource

	marks *dashboard.MergesInFlight
	held  bool
}

func (s *markerAutoMergeSource) MergePullRequest(ctx context.Context, owner, name string, number int, head string) error {
	s.held = s.marks.Active(dashboard.ForgeForgejo, owner+"/"+name, number)

	return s.fakeAutoMergeSource.MergePullRequest(ctx, owner, name, number, head)
}

func backgroundMerge(t *testing.T, mergeErr error) (*markerAutoMergeSource, *dashboard.MergesInFlight) {
	t.Helper()
	marks := &dashboard.MergesInFlight{}
	src := &markerAutoMergeSource{marks: marks}
	src.mergeErr = mergeErr
	src.result = dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true},
		PullRequests: []dashboard.PullRequest{amPR(nil)},
	}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithMergesInFlight(marks))
	agg.EnableAutoMerge(armedStore(armedKey))
	agg.Refresh(t.Context())

	return src, marks
}

func TestAutoMerge_HoldsTheMergeMarkerWhileItMerges(t *testing.T) {
	t.Parallel()
	src, _ := backgroundMerge(t, nil)

	assert.True(t, src.held)
}

func TestAutoMerge_ReleasesTheMergeMarkerAfterAMerge(t *testing.T) {
	t.Parallel()
	_, marks := backgroundMerge(t, nil)

	assert.False(t, marks.Active(dashboard.ForgeForgejo, "alrayyes/a", 1))
}

func TestAutoMerge_ReleasesTheMergeMarkerAfterAFailedMerge(t *testing.T) {
	t.Parallel()
	_, marks := backgroundMerge(t, errors.New("refused"))

	assert.False(t, marks.Active(dashboard.ForgeForgejo, "alrayyes/a", 1))
}

// markerStackForge records whether the pull request was marked during a merge.
type markerStackForge struct {
	*stackForge

	marks *dashboard.MergesInFlight
	held  bool
}

func (f *markerStackForge) MergePullRequest(ctx context.Context, owner, name string, number int, sha string) error {
	f.held = f.marks.Active(dashboard.ForgeGitHub, owner+"/"+name, number)

	return f.stackForge.MergePullRequest(ctx, owner, name, number, sha)
}

func stackMergeStep(t *testing.T, mergeErr error) (*markerStackForge, *dashboard.MergesInFlight) {
	t.Helper()
	marks := &dashboard.MergesInFlight{}
	inner := threeStack()
	inner.mergeErr = mergeErr
	forge := &markerStackForge{stackForge: inner, marks: marks}
	job := newStackJob()
	job.Status, job.Phase, job.Step = dashboard.MergeStackRunning, dashboard.MergeStackMerging, 0
	m := dashboard.StackMerger{Store: newMemStackStore(job), Forge: forge, Now: func() time.Time { return stackNow }, Merges: marks}
	_, _ = m.Advance(t.Context(), job)

	return forge, marks
}

func TestStackMerger_HoldsTheMergeMarkerWhileItMerges(t *testing.T) {
	t.Parallel()
	forge, _ := stackMergeStep(t, nil)

	assert.True(t, forge.held)
}

func TestStackMerger_ReleasesTheMergeMarkerAfterAMerge(t *testing.T) {
	t.Parallel()
	_, marks := stackMergeStep(t, nil)

	assert.False(t, marks.Active(dashboard.ForgeGitHub, "o/r", 1))
}

func TestStackMerger_ReleasesTheMergeMarkerAfterAFailedMerge(t *testing.T) {
	t.Parallel()
	_, marks := stackMergeStep(t, errors.New("refused"))

	assert.False(t, marks.Active(dashboard.ForgeGitHub, "o/r", 1))
}

func TestStackMerger_LeavesAMemberAlreadyBeingMergedAlone(t *testing.T) {
	t.Parallel()
	marks := &dashboard.MergesInFlight{}
	_, _ = marks.Begin(dashboard.ForgeGitHub, "o/r", 1)
	forge := threeStack()
	job := newStackJob()
	job.Status, job.Phase, job.Step = dashboard.MergeStackRunning, dashboard.MergeStackMerging, 0
	m := dashboard.StackMerger{Store: newMemStackStore(job), Forge: forge, Now: func() time.Time { return stackNow }, Merges: marks}
	_, _ = m.Advance(t.Context(), job)

	assert.NotContains(t, forge.calls, "merge #1@sha")
}

type panickingStackForge struct{ *stackForge }

func (panickingStackForge) MergePullRequest(context.Context, string, string, int, string) error {
	panic("merge blew up")
}

func TestStackMerger_ReleasesTheMergeMarkerAfterAPanickingMerge(t *testing.T) {
	t.Parallel()
	marks := &dashboard.MergesInFlight{}
	job := newStackJob()
	job.Status, job.Phase, job.Step = dashboard.MergeStackRunning, dashboard.MergeStackMerging, 0
	m := dashboard.StackMerger{Store: newMemStackStore(job), Forge: panickingStackForge{threeStack()}, Now: func() time.Time { return stackNow }, Merges: marks}
	func() {
		defer func() { _ = recover() }()
		_, _ = m.Advance(t.Context(), job)
	}()

	assert.False(t, marks.Active(dashboard.ForgeGitHub, "o/r", 1))
}

func markedBackgroundSource(marks *dashboard.MergesInFlight) (*markerAutoMergeSource, *dashboard.Aggregator) {
	src := &markerAutoMergeSource{marks: marks}
	src.result = dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true},
		PullRequests: []dashboard.PullRequest{amPR(nil)},
	}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithMergesInFlight(marks))
	agg.EnableAutoMerge(armedStore(armedKey))

	return src, agg
}

func TestAutoMerge_SkipsAPullRequestWhoseMergeMarkerIsHeld(t *testing.T) {
	t.Parallel()
	marks := &dashboard.MergesInFlight{}
	_, _ = marks.Begin(dashboard.ForgeForgejo, "alrayyes/a", 1)
	src, agg := markedBackgroundSource(marks)
	agg.Refresh(t.Context())

	assert.Empty(t, src.mergedPullRequests())
}

func TestAutoMerge_MergesOnceTheMarkerIsReleasedBecauseTheSkipBurnedNoAttempt(t *testing.T) {
	t.Parallel()
	marks := &dashboard.MergesInFlight{}
	release, _ := marks.Begin(dashboard.ForgeForgejo, "alrayyes/a", 1)
	src, agg := markedBackgroundSource(marks)
	agg.Refresh(t.Context())
	release()
	agg.Refresh(t.Context())

	assert.Equal(t, []string{"alrayyes/a#1"}, src.mergedPullRequests())
}
