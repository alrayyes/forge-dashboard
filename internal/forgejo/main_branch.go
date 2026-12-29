package forgejo

import (
	"cmp"
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// ReadMainBranch implements dashboard.MainBranchReader (#1224): the CI status
// of repo's default branch, from the Actions runs Forgejo lists for it. The
// newest commit with a run is the one that counts, and every workflow that ran
// on it is folded into one status, since a commit with a green lint and a red
// test is a broken main. Only the newest run of each workflow counts
// (newestBranchRuns). The pill counts the commit's jobs, not its runs. Costs
// one list call, one more for the commit and one for the jobs of each run,
// except a finished run's, which are read once and kept.
//
// A repo with no default branch, no run, or an instance without Actions comes
// back as status none. A runs list that fails is an error, so the caller keeps
// the repo's earlier row rather than showing none.
//
// With an advisory scanner set (SetAdvisoryScanner) the row also carries the
// repo's open dependency advisories, read from its lockfiles and remembered for
// fifteen minutes (see advisoriesFor).
func (c *Client) ReadMainBranch(ctx context.Context, repo dashboard.RepoRef) (dashboard.MainBranch, error) {
	row, err := c.readBranchRuns(ctx, repo)
	if err != nil {
		return row, err
	}
	if repo.DefaultBranch != "" {
		row.Advisories = c.advisoriesFor(ctx, repo)
	}

	return row, nil
}

// readBranchRuns is ReadMainBranch without the advisories.
func (c *Client) readBranchRuns(ctx context.Context, repo dashboard.RepoRef) (dashboard.MainBranch, error) {
	row := dashboard.MainBranch{
		Branch: repo.DefaultBranch, Status: dashboard.MainBranchNone,
		FailingJobs: []string{}, RunURL: repo.URL,
	}
	if repo.DefaultBranch == "" {
		return row, nil
	}

	listed, err := c.listBranchRuns(ctx, repo, false)
	if err != nil {
		return row, err
	}
	if len(listed) == 0 {
		return row, nil
	}
	c.recordScheduledRuns(ctx, repo, listed)
	row.RunCommits = runCommits(listed)
	runs := newestCommitRuns(listed)

	jobs, cut := c.runJobs(ctx, repo, runs)
	runs = shownBranchRuns(runs, jobs, cut)
	c.fillSettledStops(ctx, repo, runs)
	row.Status = mainBranchStatus(runs)
	checks := branchChecks(runs, jobs)
	row.Checks = countChecks(checks)
	if (row.Status == dashboard.MainBranchPassed || row.Status == dashboard.MainBranchCancelled) && row.Checks.Unknown > 0 {
		// The runs say passed, but a job nobody can grade is not a pass.
		row.Status = dashboard.MainBranchUnknown
	}
	row.Runs = dashboard.MainBranchRuns(checks)
	dashboard.WithLogInRuns(dashboard.LogSource{Forge: dashboard.ForgeForgejo, FullName: repo.FullName}, row.Runs)
	for i := range row.Runs {
		row.Runs[i].JobsTruncated = cut[row.Runs[i].RunID]
	}
	row.Commit = c.branchCommit(ctx, repo, runs[0])
	row.CommitMayTrail = true
	switch {
	case row.Status == dashboard.MainBranchFailed:
		failed := failedRuns(runs)
		row.FailingJobs = failingJobNames(failed, jobs)
		row.RunURL = failed[0].HTMLURL
	case row.Status == dashboard.MainBranchCancelled:
		// Nothing failed, so no job is named; the link is the cancelled run.
		row.RunURL = failedRuns(runs)[0].HTMLURL
	case runs[0].HTMLURL != "":
		row.RunURL = runs[0].HTMLURL
	}
	if !leftToRun(runs, row.Checks) {
		row.FinishedAt, row.DurationSeconds = runTimes(runs)
	}

	return row, nil
}

// leftToRun reports whether anything is still running or waiting, whatever the
// status says, since a failure outranks both. The counts find a job still going
// in a run that has failed. The runs find a run still going whose jobs all read
// as finished, as a cut job list can.
func leftToRun(runs []*branchRun, checks dashboard.CheckCounts) bool {
	return checks.Running+checks.Waiting > 0 || slices.ContainsFunc(runs, func(r *branchRun) bool {
		state := checkStateFromWorkflowStatus(r.Status)

		return state == dashboard.CheckRunning || state == dashboard.CheckQueued
	})
}

// ListDefaultBranchChecks implements dashboard.DefaultBranchChecker: the jobs of
// every Actions run on the newest commit of owner/name's default branch that has
// one, the commit ReadMainBranch reports, gathered the way it gathers them and
// listed as it counts them (branchChecks). Fetched on demand. A repo with no
// default branch, or no run on it, has none, as its row reads none; a failed
// lookup is an error. "Required" is a pull request's base-branch notion and
// stays unknown.
//
// The list is the pill's, on purpose: it has no commit-status or commit-scoped
// run fallback, since a Forgejo default branch's checks are its Actions runs
// and the pill counts nothing else. A job list that can't be read gives the
// run as one check, here as in the count, rather than an error that would hide
// the rest of the pipeline.
func (c *Client) ListDefaultBranchChecks(ctx context.Context, owner, name string) ([]dashboard.Check, error) {
	c = c.withContext(ctx)

	repoPath := fmt.Sprintf("/repos/%s/%s", owner, name)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", repoPath)
	repo, resp, err := c.sdk.GetRepo(owner, name)
	if err != nil {
		return nil, c.forgejoError(ctx, http.MethodGet, repoPath, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, repoPath, resp.StatusCode, requestlog.OutcomeSuccess)
	if repo.DefaultBranch == "" {
		return nil, nil
	}

	ref := dashboard.RepoRef{FullName: owner + "/" + name, Owner: owner, Name: name, DefaultBranch: repo.DefaultBranch}
	runs, err := c.branchRuns(ctx, ref)
	if err != nil || len(runs) == 0 {
		return nil, err
	}

	// The same runs and jobs the row counts (see ReadMainBranch), so the list
	// and the pill can't describe different pipelines. branchRuns sorts newest
	// first and keeps one commit's runs, so runs[0] is the commit the row reports.
	jobs, cut := c.runJobs(ctx, ref, runs)
	runs = shownBranchRuns(runs, jobs, cut)
	c.fillSettledStops(ctx, ref, runs)
	checks := branchChecks(runs, jobs)
	keys := jobExcerptKeys(ref, jobs)
	c.addJobTimes(ctx, owner, name, checks, keys)
	c.rememberFailedJobs(owner, name, checks, keys)

	return checks, nil
}

// branchRun is one entry of Forgejo's Actions runs list, decoded by hand: the
// SDK's ActionWorkflowRun expects GitHub's field names (head_sha, head_branch,
// started_at), none of which Forgejo sends, so every run came back with an
// empty commit and branch and the whole history folded into one verdict
// (#1264). Forgejo's names are recorded in testdata/actions_runs_master.json.
type branchRun struct {
	ID         int64  `json:"id"`
	Title      string `json:"title"`
	WorkflowID string `json:"workflow_id"`
	Number     int64  `json:"index_in_repo"`
	Ref        string `json:"prettyref"` // the branch, "#N" for a pull request
	Event      string `json:"event"`
	// TriggerEvent is what started the run.
	TriggerEvent string    `json:"trigger_event"`
	CommitSHA    string    `json:"commit_sha"`
	Status       string    `json:"status"`
	CreatedAt    time.Time `json:"created"`
	StartedAt    time.Time `json:"started"`
	StoppedAt    time.Time `json:"stopped"`
	HTMLURL      string    `json:"html_url"`
	Trigger      *struct {
		Login string `json:"login"`
	} `json:"trigger_user"`
	settled bool // read as finished from its jobs, though listed as running
}

// branchRuns is every Actions run on the newest commit that has one on repo's
// default branch, newest run first. Forgejo ignores the branch filter, so the
// branch is checked here, and pull request runs, whose ref is "#N", never match.
func (c *Client) branchRuns(ctx context.Context, repo dashboard.RepoRef) ([]*branchRun, error) {
	return c.branchRunsList(ctx, repo, false)
}

// branchRunsList is branchRuns, where strict turns a 404 on the runs list (an
// instance too old for it, or with Actions off) into an error instead of "no
// runs". A rerun is strict: "no failed job" would be false when the list could
// not be read.
func (c *Client) branchRunsList(ctx context.Context, repo dashboard.RepoRef, strict bool) ([]*branchRun, error) {
	runs, err := c.listBranchRuns(ctx, repo, strict)

	return newestCommitRuns(runs), err
}

// newestCommitRuns is runs, newest first, cut to those on the first one's
// commit.
func newestCommitRuns(runs []*branchRun) []*branchRun {
	if len(runs) == 0 {
		return nil
	}

	sha := runs[0].CommitSHA

	return slices.DeleteFunc(slices.Clone(runs), func(r *branchRun) bool { return r.CommitSHA != sha })
}

// runCommits is each commit runs are on, once, in order.
func runCommits(runs []*branchRun) []string {
	var out []string
	for _, r := range runs {
		if !slices.Contains(out, r.CommitSHA) {
			out = append(out, r.CommitSHA)
		}
	}

	return out
}

// listBranchRuns is every Actions run the runs list names on repo's default
// branch, of any commit, newest run first.
func (c *Client) listBranchRuns(ctx context.Context, repo dashboard.RepoRef, strict bool) ([]*branchRun, error) {
	path := fmt.Sprintf("/repos/%s/%s/actions/runs", repo.Owner, repo.Name)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
	body, resp, err := c.rawRequest(ctx, http.MethodGet, fmt.Sprintf("%s?page=1&limit=%d&branch=%s", path, pageLimit, url.QueryEscape(repo.DefaultBranch)), nil)
	if err != nil {
		if !strict && resp != nil && resp.StatusCode == http.StatusNotFound {
			// An instance too old for /actions/runs, or one with Actions off.
			c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, string(dashboard.ForgeErrorNotFound))

			return nil, nil
		}

		return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
	}

	var list struct {
		WorkflowRuns []*branchRun `json:"workflow_runs"`
	}
	if err := decodeRaw(ctx, path, resp, body, &list); err != nil {
		return nil, fmt.Errorf("forgejo: unmarshal action runs response: %w", err)
	}

	var runs []*branchRun
	for _, r := range list.WorkflowRuns {
		if r.Ref == repo.DefaultBranch && !isPullRequestEvent(r.Event) {
			runs = append(runs, r)
		}
	}
	slices.SortFunc(runs, func(a, b *branchRun) int { return int(b.ID - a.ID) })

	return runs, nil
}

// mainBranchStatus folds the runs of one commit into one status. A real failure
// wins over a run still going; runs that were only cancelled, with nothing left
// running to replace them, are Cancelled: nothing broke (#1950). This differs on
// purpose from a pull request's rollup (#722), which still reads them as failed.
func mainBranchStatus(runs []*branchRun) dashboard.MainBranchStatus {
	var failed, cancelled, running, unknown bool
	for _, r := range runs {
		switch checkStateFromWorkflowStatus(r.Status) {
		case dashboard.CheckFailure:
			failed = true
		case dashboard.CheckCancelled:
			cancelled = true
		case dashboard.CheckRunning, dashboard.CheckQueued:
			running = true
		case dashboard.CheckUnknown:
			// A run nobody can grade is not a pass, and not known to be going.
			unknown = true
		}
	}
	switch {
	case failed:
		return dashboard.MainBranchFailed
	case running:
		return dashboard.MainBranchRunning
	case unknown:
		return dashboard.MainBranchUnknown
	case cancelled:
		return dashboard.MainBranchCancelled
	default:
		return dashboard.MainBranchPassed
	}
}

// settledRuns is runs with each run the list still calls running, but whose jobs
// have all finished, read as finished. The runs list is read before the jobs, so
// a run can end in between; folding the status from the stale list would leave
// the row running beside counts that show nothing running. The run takes the
// state its jobs give it: failed if any failed, else cancelled if any was, else
// passed. A run with no readable jobs, or a job still going, is left as listed.
// The settled run takes its stop time from the latest job to complete, so the
// row keeps a finish time and duration; where jobs name none, as on Forgejo,
// fillSettledStops reads the run for it. A run in cut is one whose job list the
// forge says is cut short, and a run can't be called over from a part of its
// jobs, so it is left as listed, however few jobs were read.
func settledRuns(runs []*branchRun, jobs map[int64][]*gitea.ActionWorkflowJob, cut map[int64]bool) []*branchRun {
	out := make([]*branchRun, len(runs))
	for i, r := range runs {
		out[i] = r
		list := jobs[r.ID]
		if len(list) == 0 || cut[r.ID] || checkStateFromWorkflowStatus(r.Status) != dashboard.CheckRunning {
			continue
		}
		status, stopped, over := jobsOutcome(list)
		if !over {
			continue
		}
		settled := *r
		settled.StoppedAt = stopped
		settled.Status = status
		settled.settled = true
		out[i] = &settled
	}

	return out
}

// jobsOutcome reads a run's finished jobs as the status the run ends in, and the
// latest time one completed. over is false while any job is running or queued.
func jobsOutcome(list []*gitea.ActionWorkflowJob) (status string, stopped time.Time, over bool) {
	var failed, cancelled bool
	for _, j := range list {
		if j.CompletedAt.After(stopped) {
			stopped = j.CompletedAt
		}
		switch checkStateFromWorkflowStatus(j.Status) {
		case dashboard.CheckRunning, dashboard.CheckQueued:
			return "", time.Time{}, false
		case dashboard.CheckFailure:
			failed = true
		case dashboard.CheckCancelled:
			cancelled = true
		case dashboard.CheckSuccess, dashboard.CheckSkipped:
		}
	}
	switch {
	case failed:
		return "failure", stopped, true
	case cancelled:
		return "cancelled", stopped, true
	}

	return "success", stopped, true
}

// runJobs reads the jobs of every run, by run id. A run whose jobs can't be
// read is left out, and counts as one check (see branchChecks, countChecks).
// Which lists are kept for a repeat poll is readRunJobs's rule. The second
// result holds the runs whose list is cut short: the forge has more jobs than
// were read.
func (c *Client) runJobs(ctx context.Context, repo dashboard.RepoRef, runs []*branchRun) (map[int64][]*gitea.ActionWorkflowJob, map[int64]bool) {
	out := make(map[int64][]*gitea.ActionWorkflowJob, len(runs))
	cut := map[int64]bool{}
	for _, run := range runs {
		jobs, whole, err := c.readWholeRunJobs(ctx, repo.Owner, repo.Name, run.ID, run.Status, run.StartedAt, run.StoppedAt)
		if err != nil {
			slog.Warn("list default-branch run jobs failed", "forge", dashboard.ForgeForgejo, "repo", repo.FullName, "run", run.ID, "error", err)

			continue
		}
		out[run.ID] = jobs
		if !whole {
			cut[run.ID] = true
		}
	}

	return out, cut
}

// jobsCatchUp is how long after a run finishes the forge may still answer an
// empty job list for it.
const jobsCatchUp = 5 * time.Minute

// isPassing reports whether status is one a run ends well in.
func isPassing(status string) bool {
	switch checkStateFromWorkflowStatus(status) {
	case dashboard.CheckSuccess, dashboard.CheckSkipped:
		return true
	case dashboard.CheckFailure, dashboard.CheckCancelled, dashboard.CheckRunning, dashboard.CheckQueued:
		return false
	}

	return false
}

// isFinished reports whether status is one a run ends in, by the same reading
// of the forge's words that checkStateFromWorkflowStatus gives the checks.
func isFinished(status string) bool {
	switch checkStateFromWorkflowStatus(status) {
	case dashboard.CheckSuccess, dashboard.CheckFailure, dashboard.CheckCancelled, dashboard.CheckSkipped:
		return true
	case dashboard.CheckRunning, dashboard.CheckQueued:
		return false
	}

	return false
}

// branchChecks is the checks of the commit's runs: each run's jobs, or, for a
// run with no readable job list, the run itself as one check named after its
// workflow, so a failed read shows less detail, never nothing. It is the one
// list both the pill's counts (countChecks) and the pipeline dialog come from,
// so a count never has a job behind it that the dialog hides.
func branchChecks(runs []*branchRun, jobs map[int64][]*gitea.ActionWorkflowJob) []dashboard.Check {
	var out []dashboard.Check
	for _, r := range runs {
		if list := jobs[r.ID]; len(list) > 0 {
			for _, j := range list {
				job := withRun(withJobTimes(dashboard.Check{
					Name:       j.Name,
					State:      branchJobState(r, j),
					WaitingFor: jobWaiting(j.Status, r.Status),
					URL:        j.HTMLURL,
					JobID:      j.ID,
					JobAttempt: j.RunAttempt,

					ReportedConclusion: reportedConclusion(j.Status),
					ReportedStatus:     dashboard.UnknownWord(branchJobState(r, j), j.Status),
				}, j), r.ID, branchWorkflow(r), r.Title, r.Number)
				job.KnownQueued = job.State == dashboard.CheckQueued && notStarted(j.Status)
				out = append(out, withRunFacts(job, r.Status, r.StartedAt, r.StoppedAt))
			}

			continue
		}
		stand := withRun(dashboard.Check{
			Name: runName(r), State: checkStateFromWorkflowStatus(r.Status), URL: r.HTMLURL,
			ReportedConclusion: reportedConclusion(r.Status),
			ReportedStatus:     dashboard.UnknownWord(checkStateFromWorkflowStatus(r.Status), r.Status),
		}, r.ID, branchWorkflow(r), r.Title, r.Number)
		stand.KnownQueued = notStarted(r.Status)
		out = append(out, withRunFacts(stand, r.Status, r.StartedAt, r.StoppedAt))
	}

	return out
}

// branchJobState is the state a job counts in. A job whose needs failed is
// never started: Forgejo leaves it blocked in a run that has failed, so it is
// no wait and reads as cancelled, which the counts leave out as they do for a
// pull request (blockedInFailedRuns). A queued job of the failed run, or a
// blocked one in a run that can still go, stays a wait.
func branchJobState(r *branchRun, j *gitea.ActionWorkflowJob) dashboard.CheckState {
	if j.Status == "blocked" && checkStateFromWorkflowStatus(r.Status) == dashboard.CheckFailure {
		return dashboard.CheckCancelled
	}

	return checkStateFromWorkflowStatus(j.Status)
}

// runName names a run for the one check that stands in for its unreadable jobs:
// its workflow file without the ref and extension ("ci.yaml@refs/heads/main"
// is "ci"), else the run's title.
func runName(r *branchRun) string {
	return cmp.Or(branchWorkflow(r), r.Title)
}

// branchWorkflow is the run's workflow file without the ref and extension, ""
// when the run names no file.
func branchWorkflow(r *branchRun) string {
	workflow, _, _ := strings.Cut(r.WorkflowID, "@")

	return strings.TrimSuffix(strings.TrimSuffix(workflow, ".yaml"), ".yml")
}

// jobExcerptKeys keys each listed job's log excerpt, by job id.
func jobExcerptKeys(repo dashboard.RepoRef, jobs map[int64][]*gitea.ActionWorkflowJob) map[int64]excerptKey {
	keys := map[int64]excerptKey{}
	for _, list := range jobs {
		for _, j := range list {
			keys[j.ID] = newExcerptKey(repo.Owner, repo.Name, j)
		}
	}

	return keys
}

// countChecks tallies checks into passed, running, waiting, failed, unknown,
// cancelled and held, so the counts add up to the jobs the pipeline lists. A
// cancelled check is still not a failure: nothing broke, and mainBranchStatus
// reads it the same way.
func countChecks(checks []dashboard.Check) dashboard.CheckCounts {
	var out dashboard.CheckCounts
	for _, c := range checks {
		tally(&out, c.State)
		if c.KnownQueued {
			out.Queued++
		}
	}

	return out
}

// tally counts one check in its state. Passed includes skipped, as on the wire.
func tally(out *dashboard.CheckCounts, state dashboard.CheckState) {
	switch state {
	case dashboard.CheckSuccess:
		out.Passed++
	case dashboard.CheckSkipped:
		out.Passed++
		out.Skipped++
	case dashboard.CheckRunning:
		out.Running++
	case dashboard.CheckQueued:
		out.Waiting++
	case dashboard.CheckFailure:
		out.Failed++
	case dashboard.CheckCancelled:
		out.Cancelled++
	case dashboard.CheckAwaitingApproval:
		out.Held++
	case dashboard.CheckUnknown:
		out.Unknown++
	}
}

// failedRuns is the runs that broke the commit: the ones that failed, or, when
// the only trouble is cancelled runs, those.
func failedRuns(runs []*branchRun) []*branchRun {
	failed := slices.DeleteFunc(slices.Clone(runs), func(r *branchRun) bool {
		return checkStateFromWorkflowStatus(r.Status) != dashboard.CheckFailure
	})
	if len(failed) > 0 {
		return failed
	}

	return slices.DeleteFunc(slices.Clone(runs), func(r *branchRun) bool {
		return checkStateFromWorkflowStatus(r.Status) != dashboard.CheckCancelled
	})
}

// failingJobNames names the failed jobs of each run, or the run's workflow file
// when its jobs weren't read or none shows as failed.
func failingJobNames(runs []*branchRun, jobs map[int64][]*gitea.ActionWorkflowJob) []string {
	names := []string{}
	for _, run := range runs {
		var failing []string
		wanted := checkStateFromWorkflowStatus(run.Status)
		for _, j := range jobs[run.ID] {
			if checkStateFromWorkflowStatus(j.Status) == wanted {
				failing = append(failing, j.Name)
			}
		}
		if len(failing) == 0 {
			workflow, _, _ := strings.Cut(run.WorkflowID, "@")
			failing = []string{workflow}
		}
		names = append(names, failing...)
	}

	return names
}

// branchCommit names the commit the runs are on, from the commit itself. A
// commit that can't be read falls back to the newest run's title and actor,
// which says less but still names it.
func (c *Client) branchCommit(ctx context.Context, repo dashboard.RepoRef, run *branchRun) *dashboard.MainBranchCommit {
	commit := dashboard.NewMainBranchCommit(repo.URL, run.CommitSHA)
	commit.Subject = run.Title
	if run.Trigger != nil {
		commit.Author = run.Trigger.Login
	}

	c = c.withContext(ctx)
	path := fmt.Sprintf("/repos/%s/%s/git/commits/%s", repo.Owner, repo.Name, run.CommitSHA)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
	got, resp, err := c.sdk.GetSingleCommit(repo.Owner, repo.Name, run.CommitSHA)
	if err != nil || got == nil || got.RepoCommit == nil {
		warnUnreadable(ctx, path, resp, err)
		slog.Debug("read default-branch commit failed", "forge", dashboard.ForgeForgejo, "repo", repo.FullName, "error", err)

		return commit
	}
	c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)

	subject, _, _ := strings.Cut(got.RepoCommit.Message, "\n")
	commit.Subject = subject
	// Only the account the forge matched: the run's trigger and the name on
	// the commit are no basis for a picture or a link.
	if author := got.Author; author != nil && author.UserName != "" {
		commit.AuthorAvatarURL = author.AvatarURL
		commit.AuthorURL = dashboard.ProfileURL(dashboard.ForgeForgejo, dashboard.WebBase(commit.URL, repo.FullName), author.UserName)
	}
	switch {
	case got.Author != nil && got.Author.UserName != "":
		commit.Author = got.Author.UserName
	case got.RepoCommit.Author != nil && got.RepoCommit.Author.Name != "":
		commit.Author = got.RepoCommit.Author.Name
	}
	if got.RepoCommit.Author != nil {
		if at, err := time.Parse(time.RFC3339, got.RepoCommit.Author.Date); err == nil {
			commit.CommittedAt = &at
		}
	}

	return commit
}

// unset is a time Forgejo left blank: Go's zero time, or the Unix epoch it
// writes for a run that has not started. Either one would make a duration of
// decades.
func unset(t time.Time) bool {
	return t.IsZero() || t.Unix() <= 0
}

// runTimes is when the last run finished and how long that run took, from its
// own start to its finish, so a nightly run days after the push run doesn't
// make the pipeline look days long. The finish is nil when no run has a real
// stop. The duration is nil when the run that finished last has no real start.
func runTimes(runs []*branchRun) (finished *time.Time, seconds *int) {
	var lastRun *branchRun
	for _, r := range runs {
		if !unset(r.StoppedAt) && (lastRun == nil || r.StoppedAt.After(lastRun.StoppedAt)) {
			lastRun = r
		}
	}
	if lastRun == nil {
		return nil, nil
	}
	last := lastRun.StoppedAt
	if unset(lastRun.StartedAt) {
		return &last, nil
	}
	d := max(int(last.Sub(lastRun.StartedAt).Seconds()), 0)

	return &last, &d
}
