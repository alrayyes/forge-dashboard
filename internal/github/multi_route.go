//nolint:wrapcheck // each call hands back the member's own error unchanged: callers classify it with errors.As.
package github

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// The calls below each go to the installation that owns the repo (Owner). They
// are the optional capabilities the aggregator and the API look for by type
// assertion on a source, so Multi has to carry every one a Client does (#4586).

// errCannot is what a call answers when the owning installation does not offer
// it. The message names the installation.
var errCannot = errors.New("cannot do this")

// ErrUnknownRepository is what a write answers for a repo no installation has
// reported. A read may fall back to the first installation; a write must not
// act through an installation that may not own the repo.
var ErrUnknownRepository = errors.New("github: unknown repository")

// routeWrite is routeTo for a call that changes something: it refuses a repo
// no installation has reported.
func routeWrite[T any](m *Multi, owner, name string) (T, error) {
	if _, known := m.lookup(owner, name); !known || len(m.members) == 0 {
		var zero T

		return zero, dashboard.NotSent(fmt.Errorf("%w: %s/%s", ErrUnknownRepository, owner, name))
	}

	return routeTo[T](m, owner, name)
}

// routeTo is the owner of owner/name as the capability T, or an error naming
// the installation when it cannot do that.
func routeTo[T any](m *Multi, owner, name string) (T, error) {
	member := m.Owner(owner, name)
	t, ok := member.Source.(T)
	if !ok {
		var zero T

		return zero, fmt.Errorf("github: installation %d %w", member.ID, errCannot)
	}

	return t, nil
}

// readFrom is a read of owner/name. When a fetch has reported the repo, the
// owning installation answers. When none has (just after a start), it asks the
// installations in turn and returns the first answer that is not Not Found, so
// a repo of a later installation still opens. Each installation is asked at
// most once. A repo none can read keeps the first installation's Not Found.
func readFrom[T, R any](m *Multi, owner, name string, call func(T) (R, error)) (R, error) {
	var zero R
	if len(m.members) == 0 {
		return zero, fmt.Errorf("github: no installation %w", errCannot)
	}
	first, known := m.lookup(owner, name)
	if known || len(m.members) == 1 {
		t, err := routeTo[T](m, owner, name)
		if err != nil {
			return zero, err
		}

		return call(t)
	}
	var firstErr error
	for i := range m.members {
		idx := (first + i) % len(m.members)
		t, ok := m.members[idx].Source.(T)
		if !ok {
			continue
		}
		r, err := call(t)
		if err == nil || !isNotFound(err) {
			return r, err
		}
		if firstErr == nil {
			firstErr = err
		}
	}
	if firstErr == nil {
		return zero, fmt.Errorf("github: installation %d %w", m.members[first].ID, errCannot)
	}

	return zero, firstErr
}

// ReviewWait implements dashboard.ApprovalReader.
func (m *Multi) ReviewWait(ctx context.Context, owner, name string, runID int64) (dashboard.ReviewWait, error) {
	return readFrom(m, owner, name, func(r dashboard.ApprovalReader) (dashboard.ReviewWait, error) {
		return r.ReviewWait(ctx, owner, name, runID)
	})
}

// PullRequestForHead implements dashboard.ApprovalReader.
func (m *Multi) PullRequestForHead(ctx context.Context, owner, name, headOwner, headBranch, headSHA string) (int, error) {
	return readFrom(m, owner, name, func(r dashboard.ApprovalReader) (int, error) {
		return r.PullRequestForHead(ctx, owner, name, headOwner, headBranch, headSHA)
	})
}

// RunHead implements dashboard.ApprovalReader.
func (m *Multi) RunHead(ctx context.Context, owner, name string, runID int64) (string, string, error) {
	head, err := readFrom(m, owner, name, func(r dashboard.ApprovalReader) ([2]string, error) {
		headOwner, headBranch, err := r.RunHead(ctx, owner, name, runID)

		return [2]string{headOwner, headBranch}, err
	})

	return head[0], head[1], err
}

// ApproveRun implements dashboard.RunApprover.
func (m *Multi) ApproveRun(ctx context.Context, owner, name string, approval dashboard.RunApproval) error {
	t, err := routeWrite[dashboard.RunApprover](m, owner, name)
	if err != nil {
		return err
	}

	return t.ApproveRun(ctx, owner, name, approval)
}

// CancelRun implements dashboard.RunCanceler.
func (m *Multi) CancelRun(ctx context.Context, owner, name string, runID int64) error {
	t, err := routeWrite[dashboard.RunCanceler](m, owner, name)
	if err != nil {
		return err
	}

	return t.CancelRun(ctx, owner, name, runID)
}

// ListRunnableWorkflows implements dashboard.WorkflowRunner.
func (m *Multi) ListRunnableWorkflows(ctx context.Context, owner, name, ref string) ([]dashboard.RunnableWorkflow, error) {
	t, err := routeWrite[dashboard.WorkflowRunner](m, owner, name)
	if err != nil {
		return nil, err
	}

	return t.ListRunnableWorkflows(ctx, owner, name, ref)
}

// RunWorkflow implements dashboard.WorkflowRunner.
func (m *Multi) RunWorkflow(ctx context.Context, owner, name string, dispatch dashboard.WorkflowDispatch) error {
	t, err := routeWrite[dashboard.WorkflowRunner](m, owner, name)
	if err != nil {
		return err
	}

	return t.RunWorkflow(ctx, owner, name, dispatch)
}

// ListAdvisories implements dashboard.AdvisoryLister.
func (m *Multi) ListAdvisories(ctx context.Context, owner, name string) (dashboard.AdvisoryList, error) {
	t, err := routeTo[dashboard.AdvisoryLister](m, owner, name)
	if err != nil {
		return dashboard.AdvisoryList{}, err
	}

	return t.ListAdvisories(ctx, owner, name)
}

// ReadSecretAlerts implements dashboard.SecretAlertReader with the
// repository's installation.
func (m *Multi) ReadSecretAlerts(ctx context.Context, owner, name string) ([]dashboard.SecretAlert, error) {
	t, err := routeTo[dashboard.SecretAlertReader](m, owner, name)
	if err != nil {
		return nil, err
	}

	return t.ReadSecretAlerts(ctx, owner, name)
}

// ReadVulnerabilityReports implements dashboard.VulnerabilityReportReader with
// the repository's installation.
func (m *Multi) ReadVulnerabilityReports(ctx context.Context, owner, name string) ([]dashboard.VulnerabilityReport, error) {
	t, err := routeTo[dashboard.VulnerabilityReportReader](m, owner, name)
	if err != nil {
		return nil, err
	}

	return t.ReadVulnerabilityReports(ctx, owner, name)
}

// ReadCodeScanningAlerts implements dashboard.CodeScanningAlertReader with the
// repository's installation.
func (m *Multi) ReadCodeScanningAlerts(ctx context.Context, owner, name string) ([]dashboard.CodeScanningAlert, error) {
	t, err := routeTo[dashboard.CodeScanningAlertReader](m, owner, name)
	if err != nil {
		return nil, err
	}

	return t.ReadCodeScanningAlerts(ctx, owner, name)
}

// ReadRunners implements dashboard.RunnerReader with the repository's
// installation.
func (m *Multi) ReadRunners(ctx context.Context, owner, name string) ([]dashboard.Runner, error) {
	t, err := routeTo[dashboard.RunnerReader](m, owner, name)
	if err != nil {
		return nil, err
	}

	return t.ReadRunners(ctx, owner, name)
}

// SignedImageURL implements dashboard.ImageLinkResolver.
func (m *Multi) SignedImageURL(ctx context.Context, owner, name string, item dashboard.ImageItem, link string) (string, error) {
	t, err := routeTo[dashboard.ImageLinkResolver](m, owner, name)
	if err != nil {
		return "", err
	}

	return t.SignedImageURL(ctx, owner, name, item, link)
}

// ReadRepoImage implements dashboard.RepoFileReader. Only a repo an installation
// has reported is read: a link can name any owner and repo, and the answer must
// not turn the server into a reader of repos it doesn't show.
func (m *Multi) ReadRepoImage(ctx context.Context, owner, name, ref, path string, limit int) ([]byte, error) {
	if _, known := m.lookup(owner, name); !known {
		return nil, fmt.Errorf("%w: %s/%s", ErrUnknownRepository, owner, name)
	}

	return readFrom(m, owner, name, func(t dashboard.RepoFileReader) ([]byte, error) {
		return t.ReadRepoImage(ctx, owner, name, ref, path, limit)
	})
}

// PullRequestBody implements dashboard.PullRequestBodyEditor.
func (m *Multi) PullRequestBody(ctx context.Context, owner, name string, number int) (string, error) {
	t, err := routeTo[dashboard.PullRequestBodyEditor](m, owner, name)
	if err != nil {
		return "", err
	}

	return t.PullRequestBody(ctx, owner, name, number)
}

// SetPullRequestBody implements dashboard.PullRequestBodyEditor.
func (m *Multi) SetPullRequestBody(ctx context.Context, owner, name string, number int, body string) error {
	t, err := routeWrite[dashboard.PullRequestBodyEditor](m, owner, name)
	if err != nil {
		return err
	}

	return t.SetPullRequestBody(ctx, owner, name, number, body)
}

// FetchMainBranch implements dashboard.MainBranchRefresher.
func (m *Multi) FetchMainBranch(ctx context.Context, owner, name, fullName string) (dashboard.MainBranch, error) {
	t, err := routeTo[dashboard.MainBranchRefresher](m, owner, name)
	if err != nil {
		return dashboard.MainBranch{}, err
	}

	return t.FetchMainBranch(ctx, owner, name, fullName)
}

// GetPullRequestDetails implements dashboard.PullRequestDetailer.
func (m *Multi) GetPullRequestDetails(ctx context.Context, owner, name string, number int) (dashboard.PullRequestDetails, error) {
	return readFrom(m, owner, name, func(t dashboard.PullRequestDetailer) (dashboard.PullRequestDetails, error) {
		return t.GetPullRequestDetails(ctx, owner, name, number)
	})
}

// RerunFailedChecks implements dashboard.ChecksRerunner.
func (m *Multi) RerunFailedChecks(ctx context.Context, owner, name string, number int) error {
	t, err := routeWrite[dashboard.ChecksRerunner](m, owner, name)
	if err != nil {
		return err
	}

	return t.RerunFailedChecks(ctx, owner, name, number)
}

// CanRerunFailedChecks implements dashboard.ChecksRerunProber.
func (m *Multi) CanRerunFailedChecks(ctx context.Context, owner, name string, number int) error {
	t, err := routeTo[dashboard.ChecksRerunProber](m, owner, name)
	if err != nil {
		return err
	}

	return t.CanRerunFailedChecks(ctx, owner, name, number)
}

// RerunFailedDefaultBranchChecks implements dashboard.DefaultBranchRerunner.
func (m *Multi) RerunFailedDefaultBranchChecks(ctx context.Context, owner, name, branch string) error {
	t, err := routeWrite[dashboard.DefaultBranchRerunner](m, owner, name)
	if err != nil {
		return err
	}

	return t.RerunFailedDefaultBranchChecks(ctx, owner, name, branch)
}

// RerunScheduledRun implements dashboard.ScheduledRunRerunner.
func (m *Multi) RerunScheduledRun(ctx context.Context, owner, name string, runID int64) error {
	t, err := routeWrite[dashboard.ScheduledRunRerunner](m, owner, name)
	if err != nil {
		return err
	}

	return t.RerunScheduledRun(ctx, owner, name, runID)
}

// ReadAdvisories implements dashboard.AdvisoryReader.
func (m *Multi) ReadAdvisories(ctx context.Context, owner, name, repoURL string) (dashboard.Advisories, error) {
	t, err := routeTo[dashboard.AdvisoryReader](m, owner, name)
	if err != nil {
		return dashboard.Advisories{}, err
	}

	return t.ReadAdvisories(ctx, owner, name, repoURL)
}

// HasWebhook implements dashboard.WebhookChecker.
func (m *Multi) HasWebhook(ctx context.Context, owner, name string) (bool, error) {
	t, err := routeTo[dashboard.WebhookChecker](m, owner, name)
	if err != nil {
		return false, err
	}

	return t.HasWebhook(ctx, owner, name)
}

// EnsureWebhook implements dashboard.WebhookManager.
func (m *Multi) EnsureWebhook(ctx context.Context, owner, name, targetURL, secret string) error {
	t, err := routeWrite[dashboard.WebhookManager](m, owner, name)
	if err != nil {
		return err
	}

	return t.EnsureWebhook(ctx, owner, name, targetURL, secret)
}

// UpgradeWebhook implements dashboard.WebhookUpgrader.
func (m *Multi) UpgradeWebhook(ctx context.Context, owner, name, targetURL, secret string) (bool, error) {
	t, err := routeWrite[dashboard.WebhookUpgrader](m, owner, name)
	if err != nil {
		return false, err
	}

	return t.UpgradeWebhook(ctx, owner, name, targetURL, secret)
}

// RewriteWebhookSecret implements dashboard.WebhookSecretRewriter.
func (m *Multi) RewriteWebhookSecret(ctx context.Context, owner, name, targetURL, secret string) (bool, error) {
	t, err := routeWrite[dashboard.WebhookSecretRewriter](m, owner, name)
	if err != nil {
		return false, err
	}

	return t.RewriteWebhookSecret(ctx, owner, name, targetURL, secret)
}

// MergePullRequest implements dashboard.PullRequestMerger.
func (m *Multi) MergePullRequest(ctx context.Context, owner, name string, number int, expectedHeadSHA string) error {
	t, err := routeWrite[dashboard.PullRequestMerger](m, owner, name)
	if err != nil {
		return err
	}

	return t.MergePullRequest(ctx, owner, name, number, expectedHeadSHA)
}

// ReadPullRequestState implements dashboard.PullRequestStateReader.
func (m *Multi) ReadPullRequestState(ctx context.Context, owner, name string, number int) (dashboard.PullRequestState, error) {
	t, err := routeTo[dashboard.PullRequestStateReader](m, owner, name)
	if err != nil {
		return dashboard.PullRequestState{}, err
	}

	return t.ReadPullRequestState(ctx, owner, name, number)
}

// ReadQueueExit implements dashboard.QueueExitReader.
func (m *Multi) ReadQueueExit(ctx context.Context, owner, name string, number int) (dashboard.QueueExit, bool, error) {
	t, err := routeTo[dashboard.QueueExitReader](m, owner, name)
	if err != nil {
		return dashboard.QueueExit{}, false, err
	}

	return t.ReadQueueExit(ctx, owner, name, number)
}

// ClosePullRequest implements dashboard.PullRequestCloser.
func (m *Multi) ClosePullRequest(ctx context.Context, owner, name string, number int) error {
	t, err := routeWrite[dashboard.PullRequestCloser](m, owner, name)
	if err != nil {
		return err
	}

	return t.ClosePullRequest(ctx, owner, name, number)
}

// ReopenPullRequest implements dashboard.PullRequestReopener.
func (m *Multi) ReopenPullRequest(ctx context.Context, owner, name string, number int) error {
	t, err := routeWrite[dashboard.PullRequestReopener](m, owner, name)
	if err != nil {
		return err
	}

	return t.ReopenPullRequest(ctx, owner, name, number)
}

// EnableAutoMerge implements dashboard.PullRequestAutoMerger.
func (m *Multi) EnableAutoMerge(ctx context.Context, owner, name string, number int) error {
	t, err := routeWrite[dashboard.PullRequestAutoMerger](m, owner, name)
	if err != nil {
		return err
	}

	return t.EnableAutoMerge(ctx, owner, name, number)
}

// DisableAutoMerge implements dashboard.PullRequestAutoMergeDisabler.
func (m *Multi) DisableAutoMerge(ctx context.Context, owner, name string, number int) error {
	t, err := routeWrite[dashboard.PullRequestAutoMergeDisabler](m, owner, name)
	if err != nil {
		return err
	}

	return t.DisableAutoMerge(ctx, owner, name, number)
}

// UpdateBranch implements dashboard.BranchUpdater.
func (m *Multi) UpdateBranch(ctx context.Context, owner, name string, number int) (bool, error) {
	t, err := routeWrite[dashboard.BranchUpdater](m, owner, name)
	if err != nil {
		return false, err
	}

	return t.UpdateBranch(ctx, owner, name, number)
}

// CommentPullRequest implements dashboard.PullRequestCommenter.
func (m *Multi) CommentPullRequest(ctx context.Context, owner, name string, number int, body string) error {
	t, err := routeWrite[dashboard.PullRequestCommenter](m, owner, name)
	if err != nil {
		return err
	}

	return t.CommentPullRequest(ctx, owner, name, number, body)
}

// AddLabel implements dashboard.PullRequestLabeler.
func (m *Multi) AddLabel(ctx context.Context, owner, name string, number int, label string) error {
	t, err := routeWrite[dashboard.PullRequestLabeler](m, owner, name)
	if err != nil {
		return err
	}

	return t.AddLabel(ctx, owner, name, number, label)
}

// FetchRepo implements dashboard.RepoRefresher.
func (m *Multi) FetchRepo(ctx context.Context, owner, name, fullName string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	t, err := routeTo[dashboard.RepoRefresher](m, owner, name)
	if err != nil {
		return nil, nil, err
	}

	return t.FetchRepo(ctx, owner, name, fullName)
}

// ListChecks implements dashboard.PullRequestChecker.
func (m *Multi) ListChecks(ctx context.Context, owner, name string, number int) ([]dashboard.Check, error) {
	return readFrom(m, owner, name, func(t dashboard.PullRequestChecker) ([]dashboard.Check, error) {
		return t.ListChecks(ctx, owner, name, number)
	})
}

// ListDefaultBranchChecks implements dashboard.DefaultBranchChecker.
func (m *Multi) ListDefaultBranchChecks(ctx context.Context, owner, name string) ([]dashboard.Check, error) {
	return readFrom(m, owner, name, func(t dashboard.DefaultBranchChecker) ([]dashboard.Check, error) {
		return t.ListDefaultBranchChecks(ctx, owner, name)
	})
}

// DependabotAck implements dashboard.DependabotAckReader.
func (m *Multi) DependabotAck(ctx context.Context, owner, name string, number int, command string, since time.Time) (dashboard.CommandAck, error) {
	t, err := routeTo[dashboard.DependabotAckReader](m, owner, name)
	if err != nil {
		return dashboard.CommandAck{}, err
	}

	return t.DependabotAck(ctx, owner, name, number, command, since)
}

// JobLog implements dashboard.JobLogReader.
func (m *Multi) JobLog(ctx context.Context, owner, name string, id int64) (dashboard.JobLog, error) {
	t, err := routeTo[dashboard.JobLogReader](m, owner, name)
	if err != nil {
		return dashboard.JobLog{}, err
	}

	return t.JobLog(ctx, owner, name, id)
}

// RunChecks implements dashboard.RunChecksReader.
func (m *Multi) RunChecks(ctx context.Context, owner, name string, run dashboard.ScheduleRun, file string) ([]dashboard.Check, error) {
	return readFrom(m, owner, name, func(t dashboard.RunChecksReader) ([]dashboard.Check, error) {
		return t.RunChecks(ctx, owner, name, run, file)
	})
}

// FailedRunJobs implements dashboard.FailedRunJobsReader.
func (m *Multi) FailedRunJobs(ctx context.Context, owner, name string, runID int64) ([]dashboard.FailedJob, error) {
	return readFrom(m, owner, name, func(t dashboard.FailedRunJobsReader) ([]dashboard.FailedJob, error) {
		return t.FailedRunJobs(ctx, owner, name, runID)
	})
}

// CloseIssue implements dashboard.IssueCloser.
func (m *Multi) CloseIssue(ctx context.Context, owner, name string, number int, reason dashboard.IssueCloseReason) error {
	t, err := routeWrite[dashboard.IssueCloser](m, owner, name)
	if err != nil {
		return err
	}

	return t.CloseIssue(ctx, owner, name, number, reason)
}

// SetMilestoneState implements dashboard.MilestoneStateSetter.
func (m *Multi) SetMilestoneState(ctx context.Context, owner, name string, number int, state dashboard.MilestoneState) error {
	t, err := routeWrite[dashboard.MilestoneStateSetter](m, owner, name)
	if err != nil {
		return err
	}

	return t.SetMilestoneState(ctx, owner, name, number, state) //nolint:wrapcheck // the member's *ClientError is what callers classify on
}

// ReopenIssue implements dashboard.IssueReopener.
func (m *Multi) ReopenIssue(ctx context.Context, owner, name string, number int) error {
	t, err := routeWrite[dashboard.IssueReopener](m, owner, name)
	if err != nil {
		return err
	}

	return t.ReopenIssue(ctx, owner, name, number)
}

// CommentIssue implements dashboard.IssueCommenter.
func (m *Multi) CommentIssue(ctx context.Context, owner, name string, number int, body string) error {
	t, err := routeWrite[dashboard.IssueCommenter](m, owner, name)
	if err != nil {
		return err
	}

	return t.CommentIssue(ctx, owner, name, number, body)
}

// GetIssueDetails implements dashboard.IssueDetailer.
func (m *Multi) GetIssueDetails(ctx context.Context, owner, name string, number int) (dashboard.IssueDetails, error) {
	return readFrom(m, owner, name, func(t dashboard.IssueDetailer) (dashboard.IssueDetails, error) {
		return t.GetIssueDetails(ctx, owner, name, number)
	})
}

// GetMilestoneIssues implements dashboard.MilestoneIssueReader.
func (m *Multi) GetMilestoneIssues(ctx context.Context, owner, name string, number int, state dashboard.MilestoneIssueState, cursor string, limit int) (dashboard.MilestoneIssuesRead, error) {
	return readFrom(m, owner, name, func(t dashboard.MilestoneIssueReader) (dashboard.MilestoneIssuesRead, error) {
		return t.GetMilestoneIssues(ctx, owner, name, number, state, cursor, limit)
	})
}

// GetReleaseDetails implements dashboard.ReleaseDetailer.
func (m *Multi) GetReleaseDetails(ctx context.Context, owner, name, tag string) (dashboard.ReleaseDetails, error) {
	t, err := routeTo[dashboard.ReleaseDetailer](m, owner, name)
	if err != nil {
		return dashboard.ReleaseDetails{}, err
	}

	return t.GetReleaseDetails(ctx, owner, name, tag)
}

// GetDeploymentHistory implements dashboard.DeploymentHistorian.
func (m *Multi) GetDeploymentHistory(ctx context.Context, owner, name, environment string) (dashboard.DeploymentHistory, error) {
	return readFrom(m, owner, name, func(t dashboard.DeploymentHistorian) (dashboard.DeploymentHistory, error) {
		return t.GetDeploymentHistory(ctx, owner, name, environment)
	})
}

// WorkflowRunHistory implements dashboard.ScheduleHistorian.
func (m *Multi) WorkflowRunHistory(ctx context.Context, owner, name, file string) (dashboard.ScheduleHistory, error) {
	return readFrom(m, owner, name, func(t dashboard.ScheduleHistorian) (dashboard.ScheduleHistory, error) {
		return t.WorkflowRunHistory(ctx, owner, name, file)
	})
}

// ReadsReleases says every installation can list releases.
func (m *Multi) ReadsReleases() bool { return true }

// ListReleases implements dashboard.ReleaseLister.
func (m *Multi) ListReleases(ctx context.Context, owner, name string) ([]dashboard.PublishedRelease, error) {
	t, err := routeTo[releaseLister](m, owner, name)
	if err != nil {
		return nil, err
	}

	return t.ListReleases(ctx, owner, name)
}

// releaseLister is an installation's source that can list releases.
type releaseLister interface {
	ListReleases(ctx context.Context, owner, name string) ([]dashboard.PublishedRelease, error)
}

// ReadsMilestones says every installation can list milestones.
func (m *Multi) ReadsMilestones() bool { return true }

// ListMilestones implements dashboard.MilestoneLister.
func (m *Multi) ListMilestones(ctx context.Context, owner, name string) ([]dashboard.RepoMilestone, error) {
	t, err := routeTo[milestoneLister](m, owner, name)
	if err != nil {
		return nil, err
	}

	return t.ListMilestones(ctx, owner, name)
}

// milestoneLister is an installation's source that can list milestones.
type milestoneLister interface {
	ListMilestones(ctx context.Context, owner, name string) ([]dashboard.RepoMilestone, error)
}

// ReadsSchedules says every installation can list scheduled workflows.
func (m *Multi) ReadsSchedules() bool { return true }

// ListWorkflowSchedules implements dashboard.ScheduleLister.
func (m *Multi) ListWorkflowSchedules(ctx context.Context, owner, name string) ([]dashboard.WorkflowSchedule, error) {
	t, err := routeTo[dashboard.ScheduleLister](m, owner, name)
	if err != nil {
		return nil, err
	}

	return t.ListWorkflowSchedules(ctx, owner, name)
}

// LastScheduledRun implements dashboard.ScheduleLister.
func (m *Multi) LastScheduledRun(ctx context.Context, owner, name, file string) (*dashboard.ScheduleRun, error) {
	t, err := routeTo[dashboard.ScheduleLister](m, owner, name)
	if err != nil {
		return nil, err
	}

	return t.LastScheduledRun(ctx, owner, name, file)
}

// LastHandRun implements dashboard.ScheduleLister.
func (m *Multi) LastHandRun(ctx context.Context, owner, name, file, branch string, since time.Time) (*dashboard.ScheduleRun, error) {
	t, err := routeTo[dashboard.ScheduleLister](m, owner, name)
	if err != nil {
		return nil, err
	}

	return t.LastHandRun(ctx, owner, name, file, branch, since)
}

// DeletePullRequestBranch implements dashboard.PullRequestBranchDeleter.
func (m *Multi) DeletePullRequestBranch(ctx context.Context, owner, name string, number int) dashboard.BranchDeletion {
	t, err := routeWrite[dashboard.PullRequestBranchDeleter](m, owner, name)
	if err != nil {
		return dashboard.BranchDeletion{Outcome: dashboard.BranchDeleteFailed}
	}

	return t.DeletePullRequestBranch(ctx, owner, name, number)
}

// PullRequestBase implements dashboard.PullRequestRetargeter.
func (m *Multi) PullRequestBase(ctx context.Context, owner, name string, number int) (string, error) {
	t, err := routeTo[dashboard.PullRequestRetargeter](m, owner, name)
	if err != nil {
		return "", err
	}

	return t.PullRequestBase(ctx, owner, name, number)
}

// RetargetPullRequest implements dashboard.PullRequestRetargeter.
func (m *Multi) RetargetPullRequest(ctx context.Context, owner, name string, number int, base string) (bool, error) {
	t, err := routeWrite[dashboard.PullRequestRetargeter](m, owner, name)
	if err != nil {
		return false, err
	}

	return t.RetargetPullRequest(ctx, owner, name, number, base)
}

// ReadStackMember implements dashboard.StackMemberReader.
func (m *Multi) ReadStackMember(ctx context.Context, owner, name string, number int) (dashboard.StackMemberState, error) {
	t, err := routeTo[dashboard.StackMemberReader](m, owner, name)
	if err != nil {
		return dashboard.StackMemberState{}, err
	}

	return t.ReadStackMember(ctx, owner, name, number)
}

// ReadStackMemberChecks implements dashboard.StackMemberReader.
func (m *Multi) ReadStackMemberChecks(ctx context.Context, owner, name string, number int, member dashboard.StackMemberState) (dashboard.CIStatus, error) {
	t, err := routeTo[dashboard.StackMemberReader](m, owner, name)
	if err != nil {
		return dashboard.CINone, err
	}

	return t.ReadStackMemberChecks(ctx, owner, name, number, member)
}
