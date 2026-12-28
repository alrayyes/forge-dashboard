package github_test

import (
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func queueDelivery(t *testing.T, action, extra string) dashboard.RepoChange {
	t.Helper()

	body := fmt.Sprintf(`{"action":%q,%s"sender":{"login":"octocat"},
		"pull_request":{"number":5,"head":{"sha":"aaa"}},
		"repository":{"full_name":"o/r","default_branch":"main"}}`, action, extra)
	change, ok := github.WebhookChange([]byte(body))
	require.True(t, ok)

	return change
}

func TestWebhookChange_DequeuedSaysWhyThePullRequestLeft(t *testing.T) {
	t.Parallel()

	for sent, want := range map[string]dashboard.MergeQueueReason{
		"CI_FAILURE":             dashboard.MergeQueueChecksFailed,
		"ci_failure":             dashboard.MergeQueueChecksFailed,
		"CHECKS_FAILED":          dashboard.MergeQueueChecksFailed,
		"CI_TIMEOUT":             dashboard.MergeQueueTimedOut,
		"MERGE_CONFLICT":         dashboard.MergeQueueConflict,
		"BRANCH_PROTECTIONS":     dashboard.MergeQueueBranchRule,
		"QUEUE_CLEARED":          dashboard.MergeQueueCleared,
		"MANUAL":                 dashboard.MergeQueueRemoved,
		"UNKNOWN_REMOVAL_REASON": dashboard.MergeQueueNoReason,
		"":                       dashboard.MergeQueueNoReason,
		"ROLL_BACK":              dashboard.MergeQueueOtherReason,
		"SOMETHING_NEW":          dashboard.MergeQueueOtherReason,
	} {
		t.Run(sent, func(t *testing.T) {
			t.Parallel()

			change := queueDelivery(t, "dequeued", fmt.Sprintf(`"reason":%q,`, sent))

			assert.Equal(t, &dashboard.QueueExit{Number: 5, Head: "aaa", Reason: want, By: "octocat"}, change.QueueExit)
			assert.True(t, change.QueueMoved)
		})
	}
}

// A queue that merges a pull request dequeues it too.
func TestWebhookChange_DequeuedByAMergeIsNoExit(t *testing.T) {
	t.Parallel()

	for _, sent := range []string{"MERGE", "ALREADY_MERGED", "merged"} {
		change := queueDelivery(t, "dequeued", fmt.Sprintf(`"reason":%q,`, sent))

		assert.Nil(t, change.QueueExit, sent)
		assert.True(t, change.QueueMoved, sent)
	}
}

func TestWebhookChange_EnqueuedMovesTheQueue(t *testing.T) {
	t.Parallel()

	change := queueDelivery(t, "enqueued", "")

	assert.Nil(t, change.QueueExit)
	assert.True(t, change.QueueMoved)
}

func TestWebhookChange_AnotherActionLeavesTheQueueAlone(t *testing.T) {
	t.Parallel()

	change := queueDelivery(t, "synchronize", "")

	assert.Nil(t, change.QueueExit)
	assert.False(t, change.QueueMoved)
}
