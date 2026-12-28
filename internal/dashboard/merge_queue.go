package dashboard

import (
	"errors"
	"strings"
)

// ErrMergeQueued is what MergePullRequest answers when the base branch merges
// through a queue and the pull request is now in it. Nothing has merged yet,
// so a caller must neither treat it as merged nor delete its branch.
var ErrMergeQueued = errors.New("added to the merge queue")

// ErrEnqueueRefused marks a merge queue that would not take the pull request.
// It wraps the forge's own reason, which is the only account of why.
var ErrEnqueueRefused = errors.New("the merge queue refused the pull request")

// refusalFromMergeQueue says why a queue would not take a pull request, in
// GitHub's own words where they read as a sentence. The re-read state can't:
// GitHub reports a pull request on a queue branch as blocked whatever the
// queue's objection is.
func refusalFromMergeQueue(err error) ActionRefusal {
	if r, ok := refusalFromKind(err); ok {
		return r
	}
	if clientErr, ok := errors.AsType[*ClientError](err); ok {
		text := strings.TrimPrefix(clientErr.Error(), "github: graphql: ")
		if clientErr.Kind != ForgeErrorUnreachable && isPlainSentence(text) {
			return ActionRefusal{Code: ActionNotMergeable, Message: text}
		}
	}

	return unknownRefusal(err, ForgeMessage(err))
}

// queueCanTake says whether nothing the board can see stops a queue taking pr.
// GitHub reports a pull request on a queue branch as blocked, or behind, when
// the queue is exactly what will deal with it.
func queueCanTake(pr PullRequest) bool {
	// GitHub's BEHIND is read as an unknown merge status plus Behind.
	behind := pr.Behind && pr.MergeStatus == MergeUnknown
	if pr.MergeStatus != MergeBlocked && pr.MergeStatus != MergeMergeable && !behind {
		return false
	}
	// A deployment review alone isn't a failure the queue would trip on.
	if (pr.CI == CIFailure && (!pr.DeploymentWaitOnly || !pr.FailingOnlyForApproval)) || pr.CI == CICancelled {
		return false
	}

	return pr.Review == nil || (pr.Review.Decision != ReviewRequired && pr.Review.Decision != ReviewChangesRequested)
}
