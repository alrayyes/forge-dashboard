package api

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A pull request whose workflows are held for approval reads as failing but
// isn't: nothing has failed, someone has to approve. The badge leaves it out of
// Failed, still counts it in the total, and keeps a really failed one failed.
func TestBuildNavCounts_HeldForApprovalIsNotFailed(t *testing.T) {
	t.Parallel()

	var held, mixed, failed pullRequestView
	held.CI, held.AwaitingWorkflowApproval, held.FailingOnlyForApproval = dashboard.CIFailure, true, true
	// A failed job beside a held run: the flag is set, but a job really failed.
	mixed.CI, mixed.AwaitingWorkflowApproval = dashboard.CIFailure, true
	failed.CI = dashboard.CIFailure

	counts := buildNavCounts([]pullRequestView{held, mixed, failed})

	assert.Equal(t, 3, counts.PullRequests.Total)
	assert.Equal(t, 2, counts.PullRequests.Failed)
	assert.Equal(t, 0, counts.PullRequests.Running)
	assert.Equal(t, 0, counts.PullRequests.Passed)
}

// A pull request whose only trouble is a cancelled run is a part of its own:
// nothing failed, so it is not Failed, but the parts add up to the total
// (#3967).
func TestBuildNavCounts_CancelledOnlyIsItsOwnPart(t *testing.T) {
	t.Parallel()

	var cancelled pullRequestView
	cancelled.CI = dashboard.CICancelled

	counts := buildNavCounts([]pullRequestView{cancelled})

	assert.Equal(t, 1, counts.PullRequests.Total)
	assert.Equal(t, 1, counts.PullRequests.Cancelled)
	assert.Equal(t, 0, counts.PullRequests.Failed)
	assert.Equal(t, 0, counts.PullRequests.Running)
	assert.Equal(t, 0, counts.PullRequests.Passed)
	assert.Equal(t, 0, counts.PullRequests.NoChecks)
}

// A pull request held for workflow approval is a part of its own, so the parts
// add up to the total on every page (#4656).
func TestBuildNavCounts_HeldForApprovalIsItsOwnPart(t *testing.T) {
	t.Parallel()

	var held, failed pullRequestView
	held.CI, held.AwaitingWorkflowApproval, held.FailingOnlyForApproval = dashboard.CIFailure, true, true
	failed.CI = dashboard.CIFailure

	counts := buildNavCounts([]pullRequestView{held, failed}).PullRequests

	assert.Equal(t, 1, counts.AwaitingApproval)
	assert.Equal(t, 1, counts.Failed)
}

// Every state a pull request can be in is one of the parts, so the parts split
// the total on every page (#4656).
func TestBuildNavCounts_PartsAddUpToTotal(t *testing.T) {
	t.Parallel()

	for _, view := range navCountsFixtureViews() {
		held := view
		held.AwaitingWorkflowApproval, held.FailingOnlyForApproval = true, true
		for _, v := range []pullRequestView{view, held} {
			for name, c := range map[string]kindCount{
				"regular": buildNavCounts([]pullRequestView{v}).PullRequests,
				"release": buildNavCounts([]pullRequestView{v}).Releases,
				"bots":    buildNavCounts([]pullRequestView{v}).Bots,
			} {
				sum := c.Running + c.Failed + c.Passed + c.Cancelled + c.NoChecks + c.AwaitingApproval
				assert.Equal(t, c.Total, sum, "%s %+v", name, v)
			}
		}
	}
}

// What each page's nav counts say about a pull request behind its base or in
// conflict (#4656). Behind is any non-draft, non-empty pull request behind its
// base whose CI isn't failing, on any page. A conflict is any non-draft pull
// request in conflict, whatever its CI. Neither is a part of the total.
func TestBuildNavCounts_BehindAndConflictAreFactsBesideTheParts(t *testing.T) {
	t.Parallel()

	pr := func(kind dashboard.PullRequestKind, ci dashboard.CIStatus, change func(*pullRequestView)) pullRequestView {
		var v pullRequestView
		v.Kind, v.CI, v.Behind = kind, ci, true
		if change != nil {
			change(&v)
		}

		return v
	}
	conflict := func(v *pullRequestView) { v.MergeStatus = dashboard.MergeConflicting }

	counts := buildNavCounts([]pullRequestView{
		pr(dashboard.KindRegular, dashboard.CIPending, nil),
		pr(dashboard.KindRegular, dashboard.CIFailure, nil),
		pr(dashboard.KindRelease, dashboard.CISuccess, nil),
		pr(dashboard.KindRelease, dashboard.CINone, func(v *pullRequestView) { v.Empty = true }),
		pr(dashboard.KindDependency, dashboard.CISuccess, nil),
		pr(dashboard.KindDependency, dashboard.CIFailure, conflict),
		pr(dashboard.KindDependency, dashboard.CIPending, func(v *pullRequestView) { v.Draft = true }),
		pr(dashboard.KindDependency, dashboard.CIPending, func(v *pullRequestView) { v.Hidden = true; conflict(v) }),
	})

	assert.Equal(t, 1, counts.PullRequests.BehindBase, "running counts, failing doesn't")
	assert.Equal(t, 0, counts.PullRequests.InConflict)
	assert.Equal(t, 1, counts.Releases.BehindBase, "an empty one counts nowhere")
	assert.Equal(t, 1, counts.Bots.BehindBase, "a draft, a hidden one and a failing one count nowhere")
	assert.Equal(t, 1, counts.Bots.InConflict, "conflict counts whatever its CI, not hidden")
	assert.Equal(t, 2, counts.Bots.Total, "the markers add nothing to the total")
}

// A pull request whose checks all wait for a runner is queued, not running: the
// page's Queued filter holds it, so the pill counts it there too (#7306).
func TestBuildNavCounts_QueuedOnlyIsItsOwnPart(t *testing.T) {
	t.Parallel()

	var queued, running pullRequestView
	queued.CI, queued.Checks = dashboard.CIPending, dashboard.CheckCounts{Queued: 1, Waiting: 1}
	running.CI, running.Checks = dashboard.CIPending, dashboard.CheckCounts{Running: 1}

	counts := buildNavCounts([]pullRequestView{queued, running}).PullRequests

	assert.Equal(t, 1, counts.Queued)
	assert.Equal(t, 1, counts.Running)
	assert.Equal(t, 2, counts.Total)
	assert.Zero(t, counts.QueuedStarted)
}

// A pipeline with finished and queued checks and nothing running is queued, and
// counted apart so the pill can turn its ring (#9047).
func TestBuildNavCounts_QueuedPartlyRun(t *testing.T) {
	t.Parallel()

	var fresh, partly pullRequestView
	fresh.CI, fresh.Checks = dashboard.CIPending, dashboard.CheckCounts{Queued: 1, Waiting: 1}
	partly.CI, partly.Checks = dashboard.CIPending, dashboard.CheckCounts{Passed: 2, Queued: 1, Waiting: 1}

	counts := buildNavCounts([]pullRequestView{fresh, partly}).PullRequests

	assert.Equal(t, 2, counts.Queued)
	assert.Zero(t, counts.Running)
	assert.Equal(t, 1, counts.QueuedStarted)
}
