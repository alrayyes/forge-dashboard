package dashboard

import (
	"slices"
	"strings"
)

// IsReadyToMerge is the Ready quick filter (#807): mergeable, CI green and not
// a draft. It is the only way to find them by readiness: the list's order is
// last activity alone (#1532).
func IsReadyToMerge(pr PullRequest) bool {
	return pr.MergeStatus == MergeMergeable && pr.CI == CISuccess && !pr.Draft
}

// IsFailingCI is the Failing CI quick filter and the status filter's Failing
// choice, and the rule behind the menu pill's Failed number (#1946): CI reads
// failing and the cause isn't only a workflow run held for approval, which
// waits on a person and has not failed. A job that really failed beside a held
// run still counts.
func IsFailingCI(pr PullRequest) bool {
	return pr.CI == CIFailure && !pr.FailingOnlyForApproval
}

// IsQueuedOnly is the queuedOnly fact (#6660): the pipeline waits for a
// runner. CI reads pending, no check runs, and every unfinished check is known
// to be queued, so a stuck queue shows apart from progress, whether or not some
// checks have finished (#9047). A held run, a failed or ungradable check, a
// wait the forge doesn't call queued and a check list still being read all keep
// it false. CI itself is untouched.
func IsQueuedOnly(pr PullRequest) bool {
	return pr.CI == CIPending && !pr.AwaitingWorkflowApproval && !pr.ChecksIncomplete &&
		pr.Checks.queuedOnly()
}

// queuedOnly is the count half of the rule: nothing runs, nothing failed, is
// held or ungradable, and every waiting check is a known queued one.
func (c CheckCounts) queuedOnly() bool {
	return c.Running == 0 && c.Failed == 0 && c.Held == 0 && c.Unknown == 0 && c.Queued > 0 && c.Queued == c.Waiting
}

// HasFinished says whether a check has run to a pass. A skipped one never ran.
func (c CheckCounts) HasFinished() bool {
	return c.Passed > c.Skipped
}

// Going says whether a check is still running or waiting, so the pipeline has
// not finished whatever it already says.
func (c CheckCounts) Going() bool {
	return c.Running+c.Waiting > 0
}

// IsOutOfDate is the Out of date rule (#4993): the base branch has moved on and
// something is left to merge. An empty pull request has nothing to update, so
// the row draws no badge and the quick filter skips it. It is the field each
// pull request carries as outOfDate, the badge and the filter read it, and the
// Update branch refusal and the behind chip build on it.
func (pr PullRequest) IsOutOfDate() bool {
	return pr.Behind && !pr.Empty
}

// NeedsReview is the Needs review quick filter (#807): a review is
// outstanding, meaning the forge requires one or a reviewer was asked. An
// unreviewed pull request nobody was asked about is merely unreviewed,
// approved and changes requested aren't waiting on a reviewer, and an
// unknown review state (no review object) isn't the same as nobody having
// reviewed. A draft never needs review.
func NeedsReview(pr PullRequest) bool {
	if pr.Draft || pr.Review == nil {
		return false
	}

	return pr.Review.Decision == ReviewRequired ||
		(pr.Review.Decision == ReviewNone && pr.Review.RequestedReviewers > 0)
}

// ReviewRequestedFrom is "review requested from me" (#695): an open,
// non-draft pull request that asks login to review. Logins match without
// regard to case, since a forge treats them that way. An empty login matches
// nothing.
func ReviewRequestedFrom(pr PullRequest, login string) bool {
	if pr.Draft || login == "" {
		return false
	}

	return slices.ContainsFunc(pr.RequestedReviewerLogins, func(l string) bool {
		return strings.EqualFold(l, login)
	})
}
