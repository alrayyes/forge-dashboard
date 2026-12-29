package github

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
	ghsdk "github.com/google/go-github/v75/github"
)

const (
	deploymentApproved = "approved"
	// reviewComment is what GitHub's deployment history shows: the API
	// requires one.
	reviewComment = "Approved from forge-dashboard."
	onlyReviewers = "Only a required reviewer of the environment can approve this deployment."
	linkToApprove = "To approve this deployment, link your GitHub account in Settings. " +
		"Only a required reviewer of the environment can."
	cannotReadDeployments = "Your linked GitHub account can't read this run's waiting deployments. " +
		"Check that it has access to the repository."
	runIsStale    = "That run isn't for the commit you looked at, so nothing was approved. Reload and try again."
	headHasMoved  = "The pull request changed since you looked at it, so nothing was approved. Check the new commits first."
	runIsAnothers = "That run isn't one of this pull request's, so nothing was approved."
)

// ApproveRun implements dashboard.RunApprover. A run GitHub holds until a
// maintainer approves it takes one call. A run waiting on a deployment review
// is not that: GitHub refuses the call, and only then are the run's waiting
// deployments read and reviewed.
func (c *Client) ApproveRun(ctx context.Context, owner, name string, approval dashboard.RunApproval) error {
	if err := c.checkApproval(ctx, owner, name, approval); err != nil {
		return err
	}
	runID := approval.RunID
	// Taken before the approval: a deployment made after it is a later wait.
	seen := c.waitingSince(owner+"/"+name, runID)
	var environments []int64
	err := c.approveHeldRun(ctx, owner, name, runID)
	if err != nil {
		ids, reviewed, reviewErr := c.approveDeployments(ctx, owner, name, runID, err)
		if !reviewed {
			return asClientError(err)
		}
		if reviewErr != nil {
			return reviewErr
		}
		environments = ids
	}
	// What was remembered says the run still waits. The approval is noted
	// first, so a read still in flight can't store that again.
	c.requiredChecks.noteApproved(runID, environments, seen)
	c.requiredChecks.forgetHeldRun(runID)
	c.dropDeployments(owner + "/" + name)

	return nil
}

// checkApproval refuses a run that is not for the commit the person looked at
// or, from a pull request, not for its current head. Both are read now: what is
// kept can be behind. GitHub names no pull requests on a fork's run, so the run
// is matched to one by the head's repository and branch.
func (c *Client) checkApproval(ctx context.Context, owner, name string, approval dashboard.RunApproval) error {
	path := fmt.Sprintf("/repos/%s/%s/actions/runs/%d", owner, name, approval.RunID)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	run, resp, err := c.restClient.Actions.GetWorkflowRunByID(ctx, owner, name, approval.RunID)
	if err != nil {
		return asClientError(c.restError(ctx, http.MethodGet, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
	if !strings.EqualFold(run.GetHeadSHA(), approval.HeadSHA) {
		return &dashboard.ApprovalStaleError{Reason: runIsStale}
	}
	if approval.Number <= 0 {
		return nil
	}

	path = fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, approval.Number)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	pr, resp, err := c.restClient.PullRequests.Get(ctx, owner, name, approval.Number)
	if err != nil {
		return asClientError(c.restError(ctx, http.MethodGet, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
	head := pr.GetHead()
	switch {
	case !strings.EqualFold(head.GetSHA(), approval.HeadSHA):
		return &dashboard.ApprovalStaleError{Reason: headHasMoved}
	case head.GetRef() != run.GetHeadBranch() || !strings.EqualFold(head.GetRepo().GetFullName(), run.GetHeadRepository().GetFullName()):
		return &dashboard.ApprovalStaleError{Reason: runIsAnothers}
	}

	return nil
}

// approveHeldRun returns restError's error with GitHub's own kept inside, so
// the caller can tell a refusal from a failure.
func (c *Client) approveHeldRun(ctx context.Context, owner, name string, runID int64) error {
	path := fmt.Sprintf("/repos/%s/%s/actions/runs/%d/approve", owner, name, runID)
	slog.Debug("github request", "method", http.MethodPost, "url", path)
	req, err := c.restClient.NewRequest(http.MethodPost, path[1:], nil)
	if err != nil {
		return fmt.Errorf("github: %s %s: %w", http.MethodPost, path, err)
	}
	resp, err := c.restClient.Do(ctx, req, nil)
	if err != nil {
		return &refusedCall{cause: err, reported: c.restError(ctx, http.MethodPost, path, resp, err)}
	}
	c.recordRESTSuccess(ctx, http.MethodPost, path, resp)

	return nil
}

// refusedCall is a failed call: what restError makes of it, and the SDK's error.
type refusedCall struct{ cause, reported error }

func (e *refusedCall) Error() string   { return e.reported.Error() }
func (e *refusedCall) Unwrap() []error { return []error{e.reported, e.cause} }

// refusedByGitHub is true for an answer that turns the request down, as
// against a rate limit or a forge that failed.
func refusedByGitHub(err error) bool {
	response, ok := errors.AsType[*ghsdk.ErrorResponse](err)
	if !ok || response.Response == nil {
		return false
	}

	return slices.Contains([]int{http.StatusForbidden, http.StatusNotFound, http.StatusUnprocessableEntity}, response.Response.StatusCode)
}

// deploymentReviewer is who reads and reviews waiting deployments: the linked
// user where there is one, since a review counts as the person's own and only a
// required reviewer may make one. With no usable link it is this Client's own
// credential, which for an App only reads.
func (c *Client) deploymentReviewer() (rest *ghsdk.Client, asUser bool) {
	if c.commandBearer != nil {
		if _, err := c.commandBearer(); err == nil {
			return c.commandRestClient, true
		}
	}

	return c.restClient, false
}

// approveDeployments reviews the run's waiting deployments after refusal, and
// answers with the ids of the environments reviewed.
// reviewed is false when there is nothing to review, or the App was turned down
// reading them, so the refusal is still the answer. Any other failed read is
// its own answer.
func (c *Client) approveDeployments(ctx context.Context, owner, name string, runID int64, refusal error) (environments []int64, reviewed bool, err error) {
	if !refusedByGitHub(refusal) {
		return nil, false, nil
	}
	rest, asUser := c.deploymentReviewer()
	failed := c.restError
	if asUser {
		failed = c.userRestError
	}
	record := func(method, path string, resp *ghsdk.Response) {
		if asUser {
			// A user's token has its own budget.
			c.recordRequest(ctx, method, path, resp.StatusCode, requestlog.OutcomeSuccess, nil)

			return
		}
		c.recordRESTSuccess(ctx, method, path, resp)
	}

	path := fmt.Sprintf("/repos/%s/%s/actions/runs/%d/pending_deployments", owner, name, runID)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	pending, resp, err := rest.Actions.GetPendingDeployments(ctx, owner, name, runID)
	if err != nil {
		reported := failed(ctx, http.MethodGet, path, resp, err)
		slog.Warn("could not read a run's waiting deployments", "repo", owner+"/"+name, "run", runID, "error", reported)
		switch {
		case !refusedByGitHub(err):
			return nil, true, asClientError(reported)
		case asUser:
			return nil, true, &dashboard.ApprovalNotAllowedError{Reason: cannotReadDeployments}
		default:
			return nil, false, nil
		}
	}
	record(http.MethodGet, path, resp)
	if len(pending) == 0 {
		return nil, false, nil
	}

	// A review is a person's: the App's own token never makes one.
	if c.appAuthenticated && !asUser {
		return nil, true, &dashboard.ApprovalNotAllowedError{Reason: linkToApprove}
	}

	environments = approvableEnvironments(pending)
	if len(environments) == 0 {
		return nil, true, &dashboard.ApprovalNotAllowedError{Reason: onlyReviewers}
	}

	slog.Debug("github request", "method", http.MethodPost, "url", path)
	_, resp, err = rest.Actions.PendingDeployments(ctx, owner, name, runID, &ghsdk.PendingDeploymentsRequest{
		EnvironmentIDs: environments, State: deploymentApproved, Comment: reviewComment,
	})
	if err != nil {
		return nil, true, asClientError(failed(ctx, http.MethodPost, path, resp, err))
	}
	record(http.MethodPost, path, resp)

	return environments, true, nil
}

// approvableEnvironments are those whose review the token that read pending
// may make.
func approvableEnvironments(pending []*ghsdk.PendingDeployment) []int64 {
	var environments []int64
	for _, p := range pending {
		if p.GetCurrentUserCanApprove() {
			environments = append(environments, p.GetEnvironment().GetID())
		}
	}

	return environments
}

// forgetHeldRun drops the held-run answers that name runID, and those that only
// counted held runs, so the next read asks GitHub again.
func (r *requiredChecks) forgetHeldRun(runID int64) {
	r.mu.Lock()
	delete(r.reviews, runID)
	var shas []string
	for _, sha := range slices.Collect(maps.Keys(r.held)) {
		a := r.held[sha]
		counted := a.held && len(a.checks) == 0
		if counted || slices.ContainsFunc(a.checks, func(c dashboard.Check) bool { return c.RunID == runID }) {
			shas = append(shas, sha)
		}
	}
	r.mu.Unlock()
	for _, sha := range shas {
		r.forgetHeld(sha)
	}
}
