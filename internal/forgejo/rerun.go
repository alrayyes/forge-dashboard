package forgejo

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// errNothingToRerun is why a rerun found no failed Actions run on the pull
// request's head commit. Shown to a person, so it reads as a sentence and
// carries no "forgejo: " prefix the page would swap for a generic one.
var errNothingToRerun = errors.New("no failed job to rerun on this pull request")

// rerunJobPath is the route Forgejo offers to rerun one Actions job, as an
// OpenAPI path template. It first shipped in Forgejo 17.0.0, beside a route
// that reruns a whole run; 16 and earlier have no rerun route at all. The job
// route is the one used, so a job that passed doesn't go again. Forgejo
// restarts the jobs that need the one asked for along with it.
const rerunJobPath = "/repos/{owner}/{repo}/actions/jobs/{job_id}/rerun"

// firstRerunMajor is the first Forgejo major version with rerunJobPath.
const firstRerunMajor = 17

// firstForgejoMajor is the first major version only a Forgejo reports. Before
// it Forgejo numbered itself like the Gitea it forked, so a 1.x could be either
// and the button is not hidden. The forge then decides: a 404 may mean it has
// no job rerun route, which the refusal says without naming a version.
const firstForgejoMajor = 7

// errNoRerunRoute is why a rerun on a Forgejo older than firstRerunMajor never
// reaches the forge. Shown to a person, so it reads as a sentence.
var errNoRerunRoute error = &dashboard.RerunUnsupportedError{Reason: "This Forgejo is older than version 17 and has no way to rerun checks. Rerun them on the forge."}

// RerunChecksBlockedReason implements dashboard.RerunChecksBlocker: why this
// instance can't rerun checks, or "" when it can or its version isn't known.
// It never waits on the network. The version is read in the background the
// first time it is asked for, read again after an hour while it blocks, and
// retried after a failed read; until a read lands the rerun is left to the
// forge.
func (c *Client) RerunChecksBlockedReason() string {
	if major, ok := c.serverMajor(); ok && major < firstRerunMajor {
		return errNoRerunRoute.Error()
	}

	return ""
}

// rerunBlocked is the refusal for an instance with no rerun route, or nil.
// A stale answer is read again under the click's own context first.
func (c *Client) rerunBlocked(ctx context.Context) error {
	major, ok, err := c.serverMajorFor(ctx)
	if err != nil {
		return err
	}
	if !ok || major >= firstRerunMajor {
		return nil
	}

	return &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errNoRerunRoute}
}

// CanRerunFailedChecks implements dashboard.ChecksRerunProber (#3236): it finds
// the failed runs RerunFailedChecks would work on and restarts no job.
func (c *Client) CanRerunFailedChecks(ctx context.Context, owner, name string, number int) error {
	failed, err := c.failedRunsOfPullRequest(ctx, owner, name, number)
	if err != nil {
		return err
	}
	if len(failed) == 0 {
		return &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errNothingToRerun}
	}

	return nil
}

// failedRun is a run a rerun works on.
type failedRun struct {
	id int64
	// standing, when a newer run took some of it over (replacement), is the
	// positions in its job list of the jobs that still count. Nil is every job.
	standing map[int]bool
}

// toRerun is the ids of the failed jobs of the run, whose job list is jobs, that
// a rerun asks for.
func (r failedRun) toRerun(jobs []*gitea.ActionWorkflowJob) []int64 {
	if r.standing == nil {
		return failedJobIDs(jobs)
	}
	var standing []*gitea.ActionWorkflowJob
	for position, j := range jobs {
		if r.standing[position] {
			standing = append(standing, j)
		}
	}

	return failedJobIDs(standing)
}

// failedRunsOfPullRequest is the Actions runs on the pull request's head commit
// with a failed job to rerun (failedRunsOfCommit), after the version check a
// rerun needs.
func (c *Client) failedRunsOfPullRequest(ctx context.Context, owner, name string, number int) ([]failedRun, error) {
	if err := c.rerunBlocked(ctx); err != nil {
		return nil, err
	}
	c = c.withContext(ctx)
	prPath := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", prPath)
	pr, resp, err := c.sdk.GetPullRequest(owner, name, int64(number))
	if err != nil {
		return nil, c.forgejoError(ctx, http.MethodGet, prPath, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, prPath, resp.StatusCode, requestlog.OutcomeSuccess)

	var sha string
	if pr.Head != nil {
		sha = pr.Head.Sha
	}

	return c.failedRunsOfCommit(ctx, owner, name, sha)
}

// RerunFailedChecks implements dashboard.ChecksRerunner: it finds the Actions
// runs on the pull request's head commit, reads the jobs of each run that
// failed, was cancelled or is still going, and asks Forgejo to rerun each job
// that failed. A commit status doesn't say which run it came from, so the runs
// are looked up by commit instead. A status with no run behind it (an external
// CI) isn't there to find and is skipped.
//
// The rerun is a raw request, not an SDK call: the SDK drops the body of a
// refusal, and Forgejo's own reason (a token without the Actions scope, an
// instance without the route) is what a person needs.
func (c *Client) RerunFailedChecks(ctx context.Context, owner, name string, number int) error {
	failed, err := c.failedRunsOfPullRequest(ctx, owner, name, number)
	if err != nil {
		return dashboard.NotSent(err)
	}
	c = c.withContext(ctx)
	if len(failed) == 0 {
		return dashboard.NotSent(&dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errNothingToRerun})
	}
	n, err := c.rerunFailedJobs(ctx, owner, name, failed)
	if err != nil {
		return err
	}
	if n == 0 {
		return dashboard.NotSent(&dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errNothingToRerun})
	}

	return nil
}

// errNothingToRerunInRun is errNothingToRerun for one run.
var errNothingToRerunInRun = errors.New("no failed job to rerun in this run")

// RerunScheduledRun implements dashboard.ScheduledRunRerunner: it asks Forgejo
// to rerun each failed job of one run.
func (c *Client) RerunScheduledRun(ctx context.Context, owner, name string, runID int64) error {
	if err := c.rerunBlocked(ctx); err != nil {
		return dashboard.NotSent(err)
	}
	c = c.withContext(ctx)
	n, err := c.rerunFailedJobs(ctx, owner, name, []failedRun{{id: runID}})
	if err != nil {
		return err
	}
	if n == 0 {
		return dashboard.NotSent(&dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errNothingToRerunInRun})
	}

	return nil
}

// errNothingToRerunOnBranch is errNothingToRerun for a default branch.
var errNothingToRerunOnBranch = errors.New("no failed job to rerun on this branch")

// RerunFailedDefaultBranchChecks implements dashboard.DefaultBranchRerunner: it
// asks Forgejo to rerun the failed jobs of every Actions run on the newest
// commit of owner/name's default branch that has one, the commit the Main
// branches row reports, whatever the run itself reads as. Only the runs that
// row goes by count (shownBranchRuns), so a run a newer one replaced stays as
// it is. The row names the branch, so the repository isn't read to learn it.
func (c *Client) RerunFailedDefaultBranchChecks(ctx context.Context, owner, name, defaultBranch string) error {
	if err := c.rerunBlocked(ctx); err != nil {
		return dashboard.NotSent(err)
	}
	c = c.withContext(ctx)
	var failed []failedRun
	if defaultBranch != "" {
		var err error
		failed, err = c.failedRunsOfBranch(ctx, dashboard.RepoRef{
			FullName: owner + "/" + name, Owner: owner, Name: name, DefaultBranch: defaultBranch,
		})
		if err != nil {
			return dashboard.NotSent(err)
		}
	}
	if len(failed) == 0 {
		return dashboard.NotSent(&dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errNothingToRerunOnBranch})
	}
	n, err := c.rerunFailedJobs(ctx, owner, name, failed)
	if err != nil {
		return err
	}
	if n == 0 {
		return dashboard.NotSent(&dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errNothingToRerunOnBranch})
	}

	return nil
}

// failedRunsOfBranch is the runs among those repo's row shows with a failed job
// to rerun: the failed ones, and the cancelled, running or waiting ones whose job
// list has a failure (mayHoldFailedJob). A run listed as running has its jobs
// read to be graded too (shownBranchRuns), and the two questions share the read.
func (c *Client) failedRunsOfBranch(ctx context.Context, repo dashboard.RepoRef) ([]failedRun, error) {
	ctx = withJobPagesMemo(ctx)
	c = c.withContext(ctx)
	runs, err := c.branchRunsList(ctx, repo, true)
	if err != nil {
		return nil, err
	}
	going := slices.DeleteFunc(slices.Clone(runs), func(r *branchRun) bool {
		return checkStateFromWorkflowStatus(r.Status) != dashboard.CheckRunning
	})
	jobs, cut := c.runJobs(ctx, repo, going)

	var failed []failedRun
	for _, run := range shownBranchRuns(runs, jobs, cut) {
		listed := &gitea.ActionWorkflowRun{ID: run.ID, Status: run.Status}
		if !mayHoldFailure(listed) {
			continue
		}
		holds, err := c.mayHoldFailedJob(ctx, repo.Owner, repo.Name, listed)
		if err != nil {
			return nil, err
		}
		if holds {
			failed = append(failed, failedRun{id: run.ID})
		}
	}

	return failed, nil
}

// partialNote is the sentence for a refusal that came partway, and whether it
// leaves a job that may be running.
type partialNote struct {
	text string
	// mayRun is set when a job may have restarted without the forge saying so,
	// which is when "try again" would read oddly beside the refusal.
	mayRun bool
}

// rerunProgress is what a rerun has done so far, for a refusal that comes
// partway.
type rerunProgress struct {
	restarted []string
}

// partial is the sentence for a refusal after some jobs went, or after one whose
// request got no answer: which restarted, which may have, and which did not.
// notYet is the failed jobs of the run being worked on that were not restarted,
// and laterRuns the failed runs not yet looked at. maybe names the job whose
// request got no answer, which the forge may have queued; with othersMaybe the
// run's other failed jobs may have gone along with it, so they are not listed
// as left undone. It is empty when nothing restarted and nothing may have,
// since the refusal then says it all.
func (p *rerunProgress) partial(notYet []string, laterRuns int, maybe string, othersMaybe bool) partialNote {
	if len(p.restarted) == 0 && maybe == "" {
		return partialNote{}
	}
	var out []string
	if len(p.restarted) > 0 {
		out = append(out, p.restartedSentence())
	}
	if maybe != "" {
		sentence := maybe + " may have restarted"
		if othersMaybe {
			sentence += ", and so may the other failed jobs of this run"
		}
		out = append(out, sentence+".")
	}
	if skipped := listWithRuns(notYet, laterRuns); skipped != "" {
		out = append(out, "Did not restart "+skipped+".")
	}

	return partialNote{text: strings.Join(out, " "), mayRun: maybe != ""}
}

// partialUnknown is partial for a refusal that left the run's jobs unread, so
// which of its other failed jobs went along with a restarted one is not known.
func (p *rerunProgress) partialUnknown(laterRuns int) partialNote {
	if len(p.restarted) == 0 {
		return partialNote{}
	}
	out := p.restartedSentence() + " The other failed jobs of this run may have restarted with them."
	if later := listWithRuns(nil, laterRuns); later != "" {
		out += " Did not restart " + later + "."
	}

	return partialNote{text: out, mayRun: true}
}

func (p *rerunProgress) restartedSentence() string {
	return "Restarted " + strings.Join(p.restarted, ", ") + "."
}

// listWithRuns lists the job names, then a note on the failed runs not yet
// looked at, joined on with "and".
func listWithRuns(names []string, laterRuns int) string {
	var note string
	switch {
	case laterRuns == 1:
		note = "the failed jobs of 1 other run"
	case laterRuns > 1:
		note = fmt.Sprintf("the failed jobs of %d other runs", laterRuns)
	}
	switch {
	case len(names) == 0:
		return note
	case note == "":
		return strings.Join(names, ", ")
	}

	return strings.Join(names, ", ") + " and " + note
}

// withPartial returns err with the partial rerun sentence attached. An error
// that isn't a ClientError (an undecodable job list, say) is wrapped in one, so
// the sentence is not lost.
func withPartial(err error, partial partialNote) error {
	if partial.text == "" {
		return err
	}
	clientErr, ok := errors.AsType[*dashboard.ClientError](err)
	if !ok {
		return &dashboard.ClientError{Kind: dashboard.ForgeErrorUnknown, Err: err, Partial: partial.text, MayHaveRestarted: partial.mayRun}
	}
	cp := *clientErr
	cp.Partial, cp.MayHaveRestarted = partial.text, partial.mayRun

	return &cp
}

// rerunFailedJobs asks Forgejo to rerun each failed job of each run in runs, and
// says how many it asked for. A run's jobs are read once. Forgejo restarts the
// jobs that need a rerun job along with it, and refuses to rerun one that is
// going again, so before each job after the first the run's jobs are read
// again and a job that is no longer failed is left alone. That re-read can't be
// cut to one: whether a rerun restarts other jobs depends on the run's
// dependency graph, which the job list doesn't carry, so any job's rerun may
// have started the next failed one.
func (c *Client) rerunFailedJobs(ctx context.Context, owner, name string, runs []failedRun) (int, error) {
	progress := &rerunProgress{}
	for i, run := range runs {
		err := c.rerunFailedJobsOfRun(ctx, owner, name, run, progress, len(runs)-i-1)
		if err != nil {
			return len(progress.restarted), err
		}
	}

	return len(progress.restarted), nil
}

// rerunFailedJobsOfRun does rerunFailedJobs for one run. laterRuns is how many
// failed runs come after it.
func (c *Client) rerunFailedJobsOfRun(ctx context.Context, owner, name string, run failedRun, progress *rerunProgress, laterRuns int) error {
	jobs, err := c.listWholeRunJobs(ctx, owner, name, run.id)
	if err != nil {
		return c.unreadableRun(ctx, owner, name, run, err, progress, laterRuns)
	}
	failed := run.toRerun(jobs)
	for i, jobID := range failed {
		if i > 0 {
			fresh, err := c.listWholeRunJobs(ctx, owner, name, run.id)
			if err != nil {
				return withPartial(err, progress.partialUnknown(laterRuns))
			}
			jobs = fresh
			if !slices.Contains(failedJobIDs(jobs), jobID) {
				continue
			}
		}
		rerunPath := fmt.Sprintf("/repos/%s/%s/actions/jobs/%d/rerun", owner, name, jobID)
		slog.Debug("forgejo request", "method", http.MethodPost, "url", rerunPath)
		if _, resp, err := c.rawRequest(ctx, http.MethodPost, rerunPath, nil); err != nil {
			// Read from the error as the transport gave it: forgejoError keeps
			// only its text, which hides a refused dial or a failed lookup.
			mayHaveQueued := requestMayHaveQueued(resp, err)
			err = c.forgejoError(ctx, http.MethodPost, rerunPath, resp, err)

			return withPartial(err, progress.refusedPartial(jobs, failed[i:], laterRuns, mayHaveQueued))
		}
		progress.restarted = append(progress.restarted, jobNames(jobs, []int64{jobID})...)
	}

	return nil
}

// unreadableRun is the answer for a run whose jobs could not be listed whole.
// A run whose failed jobs can't be told from the rest goes again as a whole: a
// job that passed runs once more, which beats no rerun. Any other error ends the
// rerun, with what was restarted before it.
func (c *Client) unreadableRun(ctx context.Context, owner, name string, run failedRun, err error, progress *rerunProgress, laterRuns int) error {
	if errors.Is(err, errTooManyJobs) && run.standing == nil {
		return c.rerunWholeRun(ctx, owner, name, run.id, progress, laterRuns)
	}
	err = withPartial(err, progress.partial(nil, laterRuns+1, "", false))
	if len(progress.restarted) == 0 {
		return dashboard.NotSent(err)
	}

	return err
}

// rerunWholeRun asks Forgejo to rerun every job of a run, for a run whose jobs
// can't all be listed. Forgejo accepts it only for a run that has finished, and
// its refusal is the answer when the run is still going.
func (c *Client) rerunWholeRun(ctx context.Context, owner, name string, runID int64, progress *rerunProgress, laterRuns int) error {
	path := fmt.Sprintf("/repos/%s/%s/actions/runs/%d/rerun", owner, name, runID)
	slog.Debug("forgejo request", "method", http.MethodPost, "url", path)
	_, resp, err := c.rawRequest(ctx, http.MethodPost, path, nil)
	if err != nil {
		mayHaveQueued := requestMayHaveQueued(resp, err)
		err = c.forgejoError(ctx, http.MethodPost, path, resp, err)
		partial := progress.partial(nil, laterRuns+1, "", false)
		if mayHaveQueued {
			partial = progress.partial(nil, laterRuns, "every job of run "+strconv.FormatInt(runID, 10), false)
		}
		err = withPartial(err, partial)
		if len(progress.restarted) == 0 && !mayHaveQueued {
			return dashboard.NotSent(err)
		}

		return err
	}
	progress.restarted = append(progress.restarted, "every job of run "+strconv.FormatInt(runID, 10))

	return nil
}

// refusedPartial is partial for a request that failed on the first of ids, the
// failed jobs of the run from there on. A request that certainly did not go
// leaves the job, and those after it that are still failed, as not restarted.
// One that may have gone leaves the first as one that may have restarted and
// the run's other failed jobs as unknown, since Forgejo restarts the jobs that
// need a job along with it and the forge cannot be asked what it did.
func (p *rerunProgress) refusedPartial(jobs []*gitea.ActionWorkflowJob, ids []int64, laterRuns int, mayHaveQueued bool) partialNote {
	left := stillFailed(jobs, ids)
	if !mayHaveQueued {
		return p.partial(jobNames(jobs, left), laterRuns, "", false)
	}
	first := ids[0]
	others := slices.DeleteFunc(left, func(id int64) bool { return id == first })

	return p.partial(nil, laterRuns, strings.Join(jobNames(jobs, []int64{first}), ""), len(others) > 0)
}

// requestMayHaveQueued reports whether a failed job rerun request may still have
// been acted on by the forge. err is the error as the transport returned it,
// not one forgejoError has rebuilt. An answer with a failing status was a
// refusal, except a gateway's 502, 503 or 504, which a proxy can send after
// the forge queued the job. An answer that succeeded but could not be read was
// most likely acted on. With no answer at all it depends on how far the request
// got: one that provably never reached the forge (the name did not resolve, the
// connection or proxy was refused, the certificate was rejected) did nothing.
// Anything else (a timeout, a reset, a handshake that timed out, a cancelled
// wait) says nothing about what the forge did and counts as possibly queued.
func requestMayHaveQueued(resp *gitea.Response, err error) bool {
	if resp != nil && resp.Response != nil {
		switch resp.StatusCode {
		case http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
			return true
		}

		return resp.StatusCode < http.StatusMultipleChoices
	}
	var (
		dnsErr    *net.DNSError
		opErr     *net.OpError
		certErr   *tls.CertificateVerificationError
		unknownCA x509.UnknownAuthorityError
		hostErr   x509.HostnameError
		invalid   x509.CertificateInvalidError
		alert     tls.AlertError
		header    tls.RecordHeaderError
	)
	switch {
	case errors.As(err, &dnsErr), errors.As(err, &certErr), errors.As(err, &unknownCA),
		errors.As(err, &hostErr), errors.As(err, &invalid), errors.As(err, &alert), errors.As(err, &header):
		return false
	case errors.As(err, &opErr) && (opErr.Op == "dial" || opErr.Op == "proxyconnect"):
		return false
	}

	return true
}

// stillFailed is the ids that jobs still reads as failed: a job Forgejo
// restarted along with another is going again and wasn't left undone.
func stillFailed(jobs []*gitea.ActionWorkflowJob, ids []int64) []int64 {
	now := failedJobIDs(jobs)

	return slices.DeleteFunc(slices.Clone(ids), func(id int64) bool { return !slices.Contains(now, id) })
}

// jobNames is the name of each job in ids, or its id when the forge sent none.
func jobNames(jobs []*gitea.ActionWorkflowJob, ids []int64) []string {
	names := make([]string, 0, len(ids))
	for _, id := range ids {
		name := strconv.FormatInt(id, 10)
		for _, j := range jobs {
			if j.ID == id && j.Name != "" {
				name = j.Name
			}
		}
		names = append(names, name)
	}

	return names
}

// failedJobIDs is the id of every job in jobs that failed.
func failedJobIDs(jobs []*gitea.ActionWorkflowJob) []int64 {
	var ids []int64
	for _, j := range jobs {
		if checkStateFromWorkflowStatus(j.Status) == dashboard.CheckFailure {
			ids = append(ids, j.ID)
		}
	}

	return ids
}

// failedRunsOfCommit is every Actions run on commit sha with a failed job that
// still counts (replacement): a run that failed, or a cancelled, running or
// waiting one whose job list has a failure. A replaced run is left out unless a
// failure status still points at one of its jobs, and then only those jobs go
// again. Any other keeps the jobs no newer run took over (standingFailures).
// The statuses are read only when a run that may count (runsWithFailures) has a
// newer one of its workflow; when a job list can't be read, nothing is
// restarted on a guess, and readStatusesForRerun says what a failed status read
// leaves. Each job list is read once here, and the rerun reads its own afresh. A commit nobody can name has no run.
func (c *Client) failedRunsOfCommit(ctx context.Context, owner, name, sha string) ([]failedRun, error) {
	if sha == "" {
		return nil, nil
	}
	ctx = withJobPagesMemo(ctx)
	c = c.withContext(ctx)
	list, resp, err := c.listRunsForSHA(ctx, owner, name, sha)
	if err != nil {
		return nil, c.forgejoError(ctx, http.MethodGet, fmt.Sprintf("/repos/%s/%s/actions/runs", owner, name), resp, err)
	}

	replaced := replacementOf(list.WorkflowRuns, nil)
	failed, err := c.runsWithFailures(ctx, owner, name, list.WorkflowRuns, replaced)
	if err != nil {
		return nil, err
	}
	var statuses []*gitea.Status
	if hasNewerRun(failed, list.WorkflowRuns) {
		var err error
		failed, replaced, statuses, err = c.readStatusesForRerun(ctx, owner, name, sha, list.WorkflowRuns, failed, replaced)
		if err != nil {
			return nil, err
		}
	}

	var out []failedRun
	for _, run := range failed {
		standing, left, err := c.standingFailures(ctx, owner, name, run, list.WorkflowRuns, replaced, statuses)
		if err != nil {
			return nil, err
		}
		if left {
			out = append(out, standing)
		}
	}

	return out, nil
}

// mayHoldFailure is true for a run a failed job can be in: one that failed, was
// cancelled, or is still running or waiting (#5317).
func mayHoldFailure(run *gitea.ActionWorkflowRun) bool {
	switch checkStateFromWorkflowStatus(run.Status) {
	case dashboard.CheckFailure, dashboard.CheckCancelled, dashboard.CheckRunning, dashboard.CheckQueued:
		return true
	}

	return false
}

// runsWithFailures is the runs a rerun has to look at: those that failed, were
// cancelled or are still going, less the ones going or cancelled with no failed
// job. A replaced one is kept unread: only the statuses say whether any of it
// counts (standingFailures).
func (c *Client) runsWithFailures(ctx context.Context, owner, name string, runs []*gitea.ActionWorkflowRun, replaced replacement) ([]*gitea.ActionWorkflowRun, error) {
	var out []*gitea.ActionWorkflowRun
	for _, run := range runs {
		if !mayHoldFailure(run) {
			continue
		}
		if !replaced.runs[run.ID] {
			holds, err := c.mayHoldFailedJob(ctx, owner, name, run)
			if err != nil {
				return nil, err
			}
			if !holds {
				continue
			}
		}
		out = append(out, run)
	}

	return out, nil
}

// mayHoldFailedJob is true for a run that failed, and for a cancelled or
// unfinished one only when its job list has a failure. Forgejo grades a run
// with both a cancelled and a failed job as cancelled, and one with a failed
// job and a running or waiting one as running or waiting (AggregateJobStatus),
// so only the list tells (#5297, #5317).
func (c *Client) mayHoldFailedJob(ctx context.Context, owner, name string, run *gitea.ActionWorkflowRun) (bool, error) {
	if checkStateFromWorkflowStatus(run.Status) == dashboard.CheckFailure {
		return true, nil
	}
	jobs, err := c.listWholeRunJobs(ctx, owner, name, run.ID)

	return len(failedJobIDs(jobs)) > 0, err
}

// standingFailures is the run as a rerun works on it, and left is false when
// none of it still counts. A replaced run keeps the jobs run again since
// (readRanAgain) and those a failure status points at, which in a cancelled or unfinished run may be cancelled ones only,
// as Forgejo reports those as failures too, so its job list is read. Any other
// loses the jobs a newer run took over (replacement.outdate), for which the job
// lists are read, only when there is a newer run to compare with and the
// statuses were read, and have to be whole.
func (c *Client) standingFailures(ctx context.Context, owner, name string, run *gitea.ActionWorkflowRun, runs []*gitea.ActionWorkflowRun, replaced replacement, statuses []*gitea.Status) (out failedRun, left bool, err error) {
	out = failedRun{id: run.ID}
	if replaced.runs[run.ID] {
		out.standing = failedPositions(statuses, run.RunNumber)
		for _, position := range replaced.revivedPositions(run.RunNumber) {
			out.standing[position] = true
		}
		if len(out.standing) == 0 || checkStateFromWorkflowStatus(run.Status) == dashboard.CheckFailure {
			return out, len(out.standing) > 0, nil
		}
		jobs, err := c.listWholeRunJobs(ctx, owner, name, run.ID)

		return out, len(out.toRerun(jobs)) > 0, err
	}
	newer := newerRunsOf(run, runs)
	if len(newer) == 0 || replaced.standing == nil {
		// A replaced run lands here, unread, when the statuses were read in part.
		left, err = c.mayHoldFailedJob(ctx, owner, name, run)

		return out, left, err
	}
	jobs := map[int64][]*gitea.ActionWorkflowJob{}
	for _, r := range append(newer, run) {
		if jobs[r.ID], err = c.listWholeRunJobs(ctx, owner, name, r.ID); err != nil {
			return out, false, err
		}
	}
	replaced.outdate(runs, jobs)
	out.standing = map[int]bool{}
	for position := range jobs[run.ID] {
		if !replaced.dropsJob(run, position) {
			out.standing[position] = true
		}
	}

	return out, len(out.toRerun(jobs[run.ID])) > 0, nil
}

// failedPositions is the positions of the jobs of run number that a failure
// status points at.
func failedPositions(statuses []*gitea.Status, number int64) map[int]bool {
	out := map[int]bool{}
	for _, s := range statuses {
		if run, job, ok := jobTarget(s); ok && run == number && isFailureStatus(s) {
			out[job] = true
		}
	}

	return out
}

// hasNewerRun is true when a run in failed has a newer one of its workflow, which
// is when the statuses decide whether it counts.
func hasNewerRun(failed, runs []*gitea.ActionWorkflowRun) bool {
	return slices.ContainsFunc(failed, func(r *gitea.ActionWorkflowRun) bool { return len(newerRunsOf(r, runs)) > 0 })
}

// readStatusesForRerun reads the commit's statuses and what they say about
// replacement, and the failed runs that are left once those are read. When they
// can't be read, a replaced run with no failed job is dropped, as it can't
// contribute whatever they say, and the rerun goes on with no statuses if no
// run left has a newer one to compare with. Otherwise the read error is
// returned, since nothing is restarted on a guess. The jobs are listed only
// then, so readable statuses cost no extra request.
func (c *Client) readStatusesForRerun(ctx context.Context, owner, name, sha string, runs, failed []*gitea.ActionWorkflowRun, replaced replacement) ([]*gitea.ActionWorkflowRun, replacement, []*gitea.Status, error) {
	combined, whole, err := c.combinedStatus(ctx, owner, name, sha)
	if err != nil {
		left, ok := c.runsLeftWithoutStatuses(ctx, owner, name, runs, failed, replaced)
		if !ok {
			return nil, replacement{}, nil, err
		}

		return left, replacement{}, nil, nil
	}
	// As the list has it: statuses read in part replace nothing.
	replaced = replacement{}
	if whole {
		replaced = replacementOf(runs, combined.Statuses)
	}
	if err := c.readRanAgain(ctx, owner, name, runs, replaced); err != nil {
		return nil, replacement{}, nil, err
	}

	return failed, replaced, combined.Statuses, nil
}

// runsLeftWithoutStatuses is failed less the replaced runs with no failed job,
// and whether the rerun can go on with that and no statuses: not when a run
// left has a newer one, or when a job list can't be read.
func (c *Client) runsLeftWithoutStatuses(ctx context.Context, owner, name string, runs, failed []*gitea.ActionWorkflowRun, replaced replacement) ([]*gitea.ActionWorkflowRun, bool) {
	var left []*gitea.ActionWorkflowRun
	for _, run := range failed {
		if replaced.runs[run.ID] {
			holds, err := c.mayHoldFailedJob(ctx, owner, name, run)
			if err != nil {
				return nil, false
			}
			if !holds {
				continue
			}
		}
		left = append(left, run)
	}

	return left, !hasNewerRun(left, runs)
}
