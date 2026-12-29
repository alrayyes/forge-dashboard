package github

import (
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// addQueueMove records a pull request entering or leaving its merge queue.
func (p *webhookBody) addQueueMove(c *dashboard.RepoChange) {
	if p.PullRequest == nil || p.Action != "enqueued" && p.Action != "dequeued" {
		return
	}
	c.QueueMoved = true
	if p.Action != "dequeued" {
		return
	}
	reason, left := queueExitReason(p.Reason)
	if left {
		c.QueueExit = &dashboard.QueueExit{
			Number: p.PullRequest.Number, Head: p.PullRequest.Head.SHA, Reason: reason, By: p.Sender.Login,
		}
	}
}

// queueExitReason is a dequeued delivery's reason, and false for the two that
// say the queue merged the pull request. GitHub declares the reason a plain
// string, so its case isn't relied on and a value unknown here still counts.
func queueExitReason(sent string) (dashboard.MergeQueueReason, bool) {
	switch strings.ToUpper(sent) {
	case "MERGE", "MERGED", "ALREADY_MERGED":
		return "", false
	case "CI_FAILURE", "CHECKS_FAILED", "FAILED_CHECKS":
		return dashboard.MergeQueueChecksFailed, true
	case "CI_TIMEOUT":
		return dashboard.MergeQueueTimedOut, true
	case "MERGE_CONFLICT":
		return dashboard.MergeQueueConflict, true
	case "BRANCH_PROTECTIONS":
		return dashboard.MergeQueueBranchRule, true
	case "QUEUE_CLEARED":
		return dashboard.MergeQueueCleared, true
	case "MANUAL":
		return dashboard.MergeQueueRemoved, true
	case "", "UNKNOWN_REMOVAL_REASON":
		return dashboard.MergeQueueNoReason, true
	default:
		return dashboard.MergeQueueOtherReason, true
	}
}
