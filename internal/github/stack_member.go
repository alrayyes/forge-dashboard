package github

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// ReadStackMember implements dashboard.StackMemberReader: one read of the pull
// request. GitHub names its own auto-merge in that read, and says a conflict
// is confirmed with mergeable_state "dirty"; an unknown mergeable is not one.
func (c *Client) ReadStackMember(ctx context.Context, owner, name string, number int) (dashboard.StackMemberState, error) {
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	pr, resp, err := c.restClient.PullRequests.Get(ctx, owner, name, number)
	if err != nil {
		return dashboard.StackMemberState{}, asClientError(c.restError(ctx, http.MethodGet, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)

	merged := pr.GetMerged()

	return dashboard.StackMemberState{
		Merged:         merged,
		Closed:         pr.GetState() == "closed" && !merged,
		Base:           pr.GetBase().GetRef(),
		HeadSHA:        pr.GetHead().GetSHA(),
		Conflict:       pr.GetMergeableState() == "dirty",
		AutoMergeArmed: pr.AutoMerge != nil,
	}, nil
}

// ReadStackMemberChecks implements dashboard.StackMemberReader. A retarget
// starts the pull request's workflows again, and until they have, the runs on
// the head are the ones against the old base. Each run names the base of the
// pull request it ran for, so one against another base than member's is
// answered as pending whatever its result.
//
// GitHub's reference for a check run lists pull_requests[].base.ref in the
// response schema but doesn't say when it is refreshed after a base change
// (https://docs.github.com/en/rest/checks/runs). So this is a hint, not a
// proof. The job's own holds cover what it can't: it waits a while after a
// retarget before it believes "no checks" (StackMerger), and ends a wait for
// checks that never finish (MergeStackChecksWait). A stale green run whose
// base GitHub did not refresh is not caught by either, and is unverified.
func (c *Client) ReadStackMemberChecks(ctx context.Context, owner, name string, number int, member dashboard.StackMemberState) (dashboard.CIStatus, error) {
	if member.HeadSHA == "" {
		return dashboard.CINone, nil
	}
	runs, err := c.allCheckRuns(ctx, owner, name, member.HeadSHA)
	if err == nil && ranAgainstAnotherBase(runs, number, member.Base) {
		return dashboard.CIPending, nil
	}

	return c.ciStatusOfRuns(ctx, owner, name, member.HeadSHA, runs, err)
}

// ranAgainstAnotherBase reports whether a run on the head was for pull request
// number against a branch other than base.
func ranAgainstAnotherBase(runs []*ghsdk.CheckRun, number int, base string) bool {
	for _, r := range runs {
		for _, pr := range r.PullRequests {
			if pr.GetNumber() == number && pr.GetBase().GetRef() != base {
				return true
			}
		}
	}

	return false
}
