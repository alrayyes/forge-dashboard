package github

import (
	"context"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
	ghsdk "github.com/google/go-github/v75/github"
)

// waitingStatus is GitHub's word for a job or run that hasn't been let start: a
// deployment review or a wait timer, which only the run's pending deployments
// tell apart.
const waitingStatus = "waiting"

// keptReview is a run's last read waiting deployments.
type keptReview struct {
	wait dashboard.ReviewWait
	// repo is the run's "owner/name".
	repo string
	// sha is the run's commit, "" where the read didn't know it.
	sha     string
	fetched time.Time
}

// ReviewWait implements dashboard.ApprovalReader.
func (c *Client) ReviewWait(ctx context.Context, owner, name string, runID int64) (dashboard.ReviewWait, error) {
	return c.readReviewWait(ctx, owner, name, "", runID)
}

// readReviewWait is ReviewWait for a run of the commit sha.
func (c *Client) readReviewWait(ctx context.Context, owner, name, sha string, runID int64) (dashboard.ReviewWait, error) {
	began := time.Now()
	rest, asUser := c.deploymentReviewer()
	path := fmt.Sprintf("/repos/%s/%s/actions/runs/%d/pending_deployments", owner, name, runID)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	pending, resp, err := rest.Actions.GetPendingDeployments(ctx, owner, name, runID)
	if err != nil {
		failed := c.restError
		if asUser {
			failed = c.userRestError
		}

		return dashboard.ReviewWait{}, asClientError(failed(ctx, http.MethodGet, path, resp, err))
	}
	if asUser {
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess, nil)
	} else {
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
	}
	wait := reviewWaitOf(pending, c.approveBlock(ctx, asUser))
	c.requiredChecks.storeReview(owner+"/"+name, runID, sha, wait, began)

	return wait, nil
}

// approveBlock is what stops every review made through this Client, "" when
// nothing known does. asUser says the deployments were read as the linked user.
func (c *Client) approveBlock(ctx context.Context, asUser bool) dashboard.ApproveBlock {
	switch {
	case !c.appAuthenticated:
		return ""
	case !asUser:
		return dashboard.ApproveNoLinkedAccount
	case c.installation.lacksDeploymentsWrite(ctx):
		return dashboard.ApproveMissingPermission
	default:
		return ""
	}
}

// reviewWaitOf reads pending. blocked holds for every environment; without it,
// GitHub's answer says whether the token that read pending is a reviewer.
func reviewWaitOf(pending []*ghsdk.PendingDeployment, blocked dashboard.ApproveBlock) dashboard.ReviewWait {
	var wait dashboard.ReviewWait
	for _, p := range pending {
		if len(p.Reviewers) == 0 {
			continue
		}
		reason := blocked
		if reason == "" && !p.GetCurrentUserCanApprove() {
			reason = dashboard.ApproveNotReviewer
		}
		wait.Environments = append(wait.Environments, dashboard.ReviewEnvironment{
			ID: p.GetEnvironment().GetID(), Name: p.GetEnvironment().GetName(), CanApprove: reason == "", Blocked: reason,
			// Without a linked account, GitHub answered for the App.
			Reviewer: blocked != dashboard.ApproveNoLinkedAccount && p.GetCurrentUserCanApprove(),
		})
	}

	return wait
}

// keptReviewWait is ReviewWait kept for heldRunsTTL, for the lists, which are
// read far more often than a review changes. A read that fails answers with no
// review, so the job stays queued, and is kept too. The error is that read's.
func (c *Client) keptReviewWait(ctx context.Context, owner, name, sha string, runID int64) (dashboard.ReviewWait, error) {
	if wait, ok := c.requiredChecks.cachedReview(runID); ok {
		return wait, nil
	}
	began := time.Now()
	wait, err := c.readReviewWait(ctx, owner, name, sha, runID)
	if err != nil {
		slog.Debug("github waiting deployments unreadable", "repo", owner+"/"+name, "run", runID, "error", err)
		c.requiredChecks.storeReview(owner+"/"+name, runID, sha, dashboard.ReviewWait{}, began)
	}

	return wait, err
}

func (r *requiredChecks) cachedReview(runID int64) (dashboard.ReviewWait, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	kept, found := r.reviews[runID]
	if !found || time.Since(kept.fetched) > heldRunsTTL {
		return dashboard.ReviewWait{}, false
	}

	return kept.wait, true
}

// storeReview keeps what a read that began at began answered, unless the run
// has been approved, or its commit's or repository's answers dropped since.
func (r *requiredChecks) storeReview(repo string, runID int64, sha string, wait dashboard.ReviewWait, began time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.approved[runID].last.After(began) || r.dropped[sha].After(began) || r.reposDropped[strings.ToLower(repo)].After(began) {
		return
	}
	if r.reviews == nil {
		r.reviews = map[int64]keptReview{}
	}
	for id, kept := range r.reviews {
		if time.Since(kept.fetched) > heldRunsTTL {
			delete(r.reviews, id)
		}
	}
	r.reviews[runID] = keptReview{wait: wait, repo: repo, sha: sha, fetched: time.Now()}
}

// markReviewWaits turns each job of runs that GitHub calls waiting into one
// awaiting approval, when its run has a deployment a reviewer is asked about.
// waiting is the indexes of those jobs in checks.
func (c *Client) markReviewWaits(ctx context.Context, owner, name, sha string, checks []dashboard.Check, waiting []int) {
	for _, i := range waiting {
		runID := runIDOf(checks[i].URL)
		if runID == 0 {
			continue
		}
		wait, _ := c.keptReviewWait(ctx, owner, name, sha, runID)
		if len(wait.Environments) == 0 {
			continue
		}
		checks[i].State = dashboard.CheckAwaitingApproval
		if slices.ContainsFunc(wait.Environments, func(e dashboard.ReviewEnvironment) bool { return e.CanApprove }) {
			checks[i].Approvable, checks[i].HeadSHA, checks[i].HeadOwner = true, sha, owner
		}
	}
}

// commitSuites are a commit's newest check suites.
type commitSuites struct {
	Nodes []branchSuite `json:"nodes"`
}

// waiting reports a suite GitHub calls waiting. Its rollup can leave the
// waiting job out, as it does for a run started by hand, so the rollup's counts
// alone don't say that nothing waits.
func (s *commitSuites) waiting() bool {
	return s != nil && slices.ContainsFunc(s.Nodes, func(n branchSuite) bool {
		return strings.EqualFold(n.Status, waitingStatus)
	})
}

// waitingRun is a workflow run GitHub calls waiting.
type waitingRun struct {
	id        int64
	url       string
	name      string
	headOwner string
	since     time.Time
}

func waitingRuns(runs []*ghsdk.WorkflowRun) []waitingRun {
	var waiting []waitingRun
	for _, r := range runs {
		if r.GetStatus() == waitingStatus {
			waiting = append(waiting, waitingRun{
				id: r.GetID(), url: r.GetHTMLURL(), name: r.GetName(),
				headOwner: r.GetHeadRepository().GetOwner().GetLogin(), since: r.GetCreatedAt().Time,
			})
		}
	}

	return waiting
}

// reviewRunURL is the page of the newest run of sha with a deployment waiting
// for review, or "" when there is none. rollup and suites are sha's: with no
// waiting job or suite in them, nothing is asked.
func (c *Client) reviewRunURL(ctx context.Context, owner, name, sha string, rollup *statusCheckRollup, suites *commitSuites) string {
	if rollup.runsInState("WAITING") == 0 && !suites.waiting() {
		return ""
	}
	for _, run := range c.headWorkflowRuns(ctx, owner, name, sha, true).waiting {
		if wait, _ := c.keptReviewWait(ctx, owner, name, sha, run.id); len(wait.Environments) > 0 {
			return run.url
		}
	}

	return ""
}

// settleApprovals lists, on a pull request awaiting an approval, the runs the
// linked user can approve.
func (c *Client) settleApprovals(ctx context.Context, pr *dashboard.PullRequest, owner, name string, p graphqlPullRequest) {
	c.settleReviewWait(ctx, pr, owner, name, p)
	if pr.AwaitingWorkflowApproval && p.HeadRefOid != "" {
		pr.Approval = c.approvalOf(ctx, owner, name, p.HeadRefOid)
	}
}

// branchApprovalOf is approvalOf for a default branch whose newest commit has
// a held run or a deployment waiting for review.
func (c *Client) branchApprovalOf(ctx context.Context, owner, name string, ref *graphqlBranchRef) *dashboard.Approval {
	if ref == nil || (ref.heldRunURL == "" && ref.reviewRunURL == "") {
		return nil
	}

	return c.approvalOf(ctx, owner, name, ref.Target.OID)
}

// settleReviewWait reads a pull request whose head has a deployment waiting for
// review like one with a held run: failing, only for the approval it awaits.
func (c *Client) settleReviewWait(ctx context.Context, pr *dashboard.PullRequest, owner, name string, p graphqlPullRequest) {
	if pr.AwaitingWorkflowApproval || len(p.Commits.Nodes) == 0 || rollupIsOfAnotherCommit(p.Commits.Nodes, p.HeadRefOid) {
		return
	}
	commit := p.Commits.Nodes[0].Commit
	if c.reviewRunURL(ctx, owner, name, p.HeadRefOid, commit.StatusCheckRollup, commit.CheckSuites) == "" {
		return
	}
	pr.AwaitingWorkflowApproval, pr.DeploymentWaitOnly = true, true
	pr.RunAwaitingApproval = dashboard.ApprovalWaitWaiting
	if pr.CI != dashboard.CIFailure {
		pr.CI = dashboard.CIFailure
		pr.FailingOnlyForApproval = true
	}
}

// withReviewWaits notes, on each repository whose newest commit has a
// deployment waiting for review, the run's page.
func (c *Client) withReviewWaits(ctx context.Context, repos []graphqlRepo) {
	for _, r := range repos {
		ref := r.DefaultBranchRef
		if ref == nil {
			continue
		}
		ref.reviewRunURL = c.reviewRunURL(ctx, r.Owner.Login, r.Name, ref.Target.OID, ref.Target.StatusCheckRollup, ref.Target.CheckSuites)
	}
}

// RunHead implements dashboard.ApprovalReader. A check_run delivery names no
// head repository.
func (c *Client) RunHead(ctx context.Context, owner, name string, runID int64) (string, string, error) {
	path := fmt.Sprintf("/repos/%s/%s/actions/runs/%d", owner, name, runID)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	run, resp, err := c.restClient.Actions.GetWorkflowRunByID(ctx, owner, name, runID)
	if err != nil {
		return "", "", asClientError(c.restError(ctx, http.MethodGet, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)

	return run.GetHeadRepository().GetOwner().GetLogin(), run.GetHeadBranch(), nil
}

// PullRequestForHead implements dashboard.ApprovalReader. GitHub names no pull
// request on a fork's run.
func (c *Client) PullRequestForHead(ctx context.Context, owner, name, headOwner, headBranch, headSHA string) (int, error) {
	path := fmt.Sprintf("/repos/%s/%s/pulls", owner, name)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	prs, resp, err := c.restClient.PullRequests.List(ctx, owner, name, &ghsdk.PullRequestListOptions{
		State: "open", Head: headOwner + ":" + headBranch,
	})
	if err != nil {
		return 0, asClientError(c.restError(ctx, http.MethodGet, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
	for _, pr := range prs {
		if pr.GetHead().GetSHA() == headSHA {
			return pr.GetNumber(), nil
		}
	}

	return 0, nil
}

// forgetReviews drops the waits kept for a repository: its deployments moved.
func (r *requiredChecks) forgetReviews(repo string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	maps.DeleteFunc(r.reviews, func(_ int64, kept keptReview) bool { return strings.EqualFold(kept.repo, repo) })
	if r.reposDropped == nil {
		r.reposDropped = map[string]time.Time{}
	}
	r.reposDropped[strings.ToLower(repo)] = time.Now()
}
