package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func notice(level dashboard.NoticeLevel, title, line string) *dashboard.Notice {
	return &dashboard.Notice{Level: level, Title: title, Line: line}
}

// Each reason a row shows as a titled box has its short words here (#8934).
func TestAutoMergeStatusNotice_StopReasons(t *testing.T) {
	t.Parallel()

	const sentence = "This pull request needs one more approval."
	tests := []struct {
		code dashboard.ActionCode
		want *dashboard.Notice
	}{
		{dashboard.ActionAlreadyUpToDate, notice(dashboard.NoticeWarning, "Nothing left to merge", "Close this pull request")},
		{dashboard.ActionPermission, notice(dashboard.NoticeError, "The forge refused the merge", "Permission missing. Check it in Settings")},
		{dashboard.ActionForgeError, notice(dashboard.NoticeWarning, "The forge had a server error", "Auto-merge stopped. Try again in a moment")},
		{dashboard.ActionForgeRefused, notice(dashboard.NoticeError, "The forge refused the merge", sentence)},
		{dashboard.ActionUnknown, notice(dashboard.NoticeWarning, "The merge didn't go through", sentence)},
		{dashboard.ActionNotMergeable, nil},
		{dashboard.ActionRateLimited, nil},
	}
	for _, tt := range tests {
		t.Run(string(tt.code), func(t *testing.T) {
			t.Parallel()

			at := time.Now()
			pr := ghPR(func(p *dashboard.PullRequest) { p.UpdatedAt = at })

			got := dashboard.AutoMergeStatusOf(pr, &dashboard.AutoMergeFailure{UpdatedAt: at, Refusal: dashboard.ActionRefusal{Code: tt.code, Message: sentence}})

			assert.Equal(t, tt.want, got.Notice)
		})
	}
}

func TestAutoMergeStatusNotice_FromTheFields(t *testing.T) {
	t.Parallel()

	empty := dashboard.AutoMergeStatusOf(ghPR(func(p *dashboard.PullRequest) { p.Empty = true }), nil)
	assert.Equal(t, notice(dashboard.NoticeWarning, "Nothing left to merge", "Close this pull request"), empty.Notice)

	failed := dashboard.AutoMergeStatusOf(ghPR(func(p *dashboard.PullRequest) { p.CI = dashboard.CIFailure }), nil)
	assert.Nil(t, failed.Notice, "failing checks keep the pill")
}

func TestCancelledAutoMergeStatus(t *testing.T) {
	t.Parallel()

	got := dashboard.CancelledAutoMergeStatus(dashboard.ActionRefusal{Code: dashboard.ActionAlreadyUpToDate, Message: "Auto-merge cancelled: nothing left to merge."})

	assert.Equal(t, dashboard.AutoMergeStopped, got.State)
	assert.Equal(t, "Auto-merge cancelled: nothing left to merge.", got.Message)
	assert.Equal(t, notice(dashboard.NoticeWarning, "Auto-merge was cancelled", "Nothing left to merge"), got.Notice)
}

func TestAutoMergeOverdueNotice(t *testing.T) {
	t.Parallel()

	const title = "The forge hasn't merged it"
	tests := []struct {
		name   string
		mutate func(*dashboard.PullRequest)
		line   string
	}{
		{"no reason known", nil, "Checks passed. Open it on the forge to see why"},
		{"blocked by the forge", func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeBlocked }, "Blocked by the forge. A required check or review is missing"},
		{"stacked", func(p *dashboard.PullRequest) { p.StackedOn = &dashboard.StackRef{Number: 88} }, "Stacked on #88. Merge that one first"},
		{"draft", func(p *dashboard.PullRequest) { p.Draft = true }, "Draft pull request"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			got := dashboard.AutoMergeOverdueStatusOf(ghPR(tt.mutate))

			assert.Equal(t, notice(dashboard.NoticeWarning, title, tt.line), got.Notice)
		})
	}
}

func TestPullRequestStatusNotice(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		mutate func(*dashboard.PullRequest)
		want   *dashboard.Notice
	}{
		{"empty", func(p *dashboard.PullRequest) { p.Empty = true }, notice(dashboard.NoticeWarning, "Nothing left to merge", "Close this pull request")},
		{"stacked", func(p *dashboard.PullRequest) { p.StackedOn = &dashboard.StackRef{Number: 88} }, notice(dashboard.NoticeInfo, "Stacked on #88", "Merge that one first")},
		{"blocked by the forge", func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeBlocked }, notice(dashboard.NoticeWarning, "Blocked by the forge", "A required check or review is missing")},
		{"only run cancelled", func(p *dashboard.PullRequest) {
			p.MergeStatus, p.CI = dashboard.MergeBlocked, dashboard.CICancelled
		}, notice(dashboard.NoticeWarning, "Blocked, the only run was cancelled", "Run the checks again to unlock Merge")},
		{"waiting for approval", func(p *dashboard.PullRequest) {
			p.MergeStatus, p.AwaitingWorkflowApproval = dashboard.MergeBlocked, true
		}, notice(dashboard.NoticeWarning, "Workflow runs are waiting for approval", "Approve them on GitHub to unlock Merge")},
		{"confirmed conflict", func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeConflicting }, nil},
		{"draft", func(p *dashboard.PullRequest) { p.Draft = true }, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			pr := ghPR(tt.mutate)

			got := dashboard.PullRequestStatus(pr, dashboard.AllowedActions(pr, nil))

			require.NotNil(t, got)
			assert.Equal(t, tt.want, got.Notice)
		})
	}
}

func TestConflictNotice(t *testing.T) {
	t.Parallel()

	unconfirmed := func(behind bool) dashboard.PullRequest {
		return ghPR(func(p *dashboard.PullRequest) {
			p.MergeStatus, p.ConflictConfirmed, p.Behind = dashboard.MergeConflicting, new(false), behind
		})
	}
	want := func(line string) *dashboard.Notice {
		return &dashboard.Notice{Level: dashboard.NoticeWarning, Title: "Conflict not confirmed", Line: line, UnansweredLine: "Check again once the forge answers"}
	}

	assert.Equal(t, want("Update the branch to find out"), dashboard.ConflictNotice(unconfirmed(true)))
	assert.Equal(t, want("Open it on the forge to check"), dashboard.ConflictNotice(unconfirmed(false)))
	assert.Nil(t, dashboard.ConflictNotice(ghPR(func(p *dashboard.PullRequest) { p.MergeStatus = dashboard.MergeConflicting })))
}

func TestMergeQueuePlaceExplained(t *testing.T) {
	t.Parallel()

	const dropped, removed = "Dropped from the merge queue", "Removed from the merge queue"
	tests := []struct {
		reason dashboard.MergeQueueReason
		want   *dashboard.Notice
	}{
		{dashboard.MergeQueueChecksFailed, notice(dashboard.NoticeError, dropped, "Its checks failed in the queue")},
		{dashboard.MergeQueueTimedOut, notice(dashboard.NoticeError, dropped, "Its checks didn't finish in time")},
		{dashboard.MergeQueueConflict, notice(dashboard.NoticeError, dropped, "It conflicts with what's ahead of it")},
		{dashboard.MergeQueueBranchRule, notice(dashboard.NoticeError, dropped, "A branch rule stopped it")},
		{dashboard.MergeQueueCleared, notice(dashboard.NoticeWarning, dropped, "The queue was cleared. Add it again")},
		{dashboard.MergeQueueRemoved, notice(dashboard.NoticeWarning, removed, "Someone took it out")},
		{dashboard.MergeQueueNoReason, notice(dashboard.NoticeWarning, dropped, "The forge gave no reason")},
		{dashboard.MergeQueueOtherReason, notice(dashboard.NoticeWarning, dropped, "Open it on the forge to see why")},
	}
	for _, tt := range tests {
		t.Run(string(tt.reason), func(t *testing.T) {
			t.Parallel()

			place := &dashboard.MergeQueuePlace{State: dashboard.MergeQueueDropped, Reason: tt.reason}

			assert.Equal(t, tt.want, place.Explained().Notice)
			assert.Nil(t, place.Notice, "the stored place is left alone")
		})
	}

	assert.Nil(t, (&dashboard.MergeQueuePlace{State: dashboard.MergeQueueQueued, Position: 2}).Explained().Notice)
	assert.Nil(t, (*dashboard.MergeQueuePlace)(nil).Explained())
}
