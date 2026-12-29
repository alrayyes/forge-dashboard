package dashboard

import (
	"context"
	"slices"
	"strings"
	"time"
)

// MainBranchStatus is the result of the latest pipeline on a repo's default
// branch (#1224). Matches components.schemas.MainBranchStatus.
type MainBranchStatus string

// The seven things a default branch's newest commit can be in. Failed wins over
// Running: a pipeline with one job down is broken however many others still run.
// Cancelled is a commit whose only trouble is runs that were stopped, by a newer
// push or by hand: nothing broke, so it is not Failed (#1950).
// AwaitingApproval is a commit whose workflow runs GitHub holds until a
// maintainer approves them: they create no check runs, so nothing runs and
// nothing failed (#2024).
// Unknown is a commit whose only odd job is one nobody can grade: it is not a
// pass, and nothing says it is still going (#4063).
const (
	MainBranchFailed    MainBranchStatus = "failed"
	MainBranchPassed    MainBranchStatus = "passed"
	MainBranchRunning   MainBranchStatus = "running"
	MainBranchCancelled MainBranchStatus = "cancelled"
	// MainBranchAwaitingApproval is the same word a held check carries
	// (CheckAwaitingApproval).
	MainBranchAwaitingApproval MainBranchStatus = "awaiting_approval"
	MainBranchUnknown          MainBranchStatus = "unknown"
	MainBranchNone             MainBranchStatus = "none"
)

// MainBranchStatusOfCI maps a combined CIStatus onto a default branch's status.
func MainBranchStatusOfCI(ci CIStatus) MainBranchStatus {
	switch ci {
	case CIFailure:
		return MainBranchFailed
	case CISuccess:
		return MainBranchPassed
	case CIPending:
		return MainBranchRunning
	default:
		return MainBranchNone
	}
}

// MainBranchCommit is the newest commit on a default branch. Matches
// components.schemas.MainBranchCommit.
type MainBranchCommit struct {
	// SHA is shortened to seven characters.
	SHA string `json:"sha"`
	// FullSHA is the whole commit id, and URL the commit's page on the forge.
	FullSHA string `json:"fullSha,omitempty"`
	URL     string `json:"url,omitempty"`
	Subject string `json:"subject"`
	Author  string `json:"author"`
	// AuthorAvatarURL is the forge's own avatar URL for this commit's author,
	// and AuthorURL their profile page. Each is empty when the forge gives
	// none, and neither is guessed from a name.
	AuthorAvatarURL string `json:"authorAvatarUrl"`
	AuthorURL       string `json:"authorUrl"`
	// CommittedAt is nil when the forge didn't say.
	CommittedAt *time.Time `json:"committedAt"`
}

// NewMainBranchCommit names a commit by its id on the repository at repoURL.
// Every forge read here serves a commit's page at /commit/<id>.
func NewMainBranchCommit(repoURL, sha string) *MainBranchCommit {
	commit := &MainBranchCommit{SHA: ShortSHA(sha), FullSHA: sha}
	if repoURL != "" && sha != "" {
		commit.URL = strings.TrimSuffix(repoURL, "/") + "/commit/" + sha
	}

	return commit
}

// ShortSHA cuts a commit id to the seven characters a person recognises.
func ShortSHA(sha string) string {
	const short = 7
	if len(sha) <= short {
		return sha
	}

	return sha[:short]
}

// MainBranchUnreleased is what a default branch holds beyond the repository's
// latest release. Matches components.schemas.MainBranchUnreleased.
type MainBranchUnreleased struct {
	// Commits is how many commits the branch is ahead of the release's tag.
	// Zero when Unknown.
	Commits int `json:"commits"`
	// Unknown is true when the forge couldn't be asked and nothing earlier
	// answers for this release: the branch may be ahead, and a client doesn't
	// show that as a count.
	Unknown bool `json:"unknown,omitempty"`
	// OldestCommittedAt is nil when the forge didn't say.
	OldestCommittedAt *time.Time `json:"oldestCommittedAt"`
}

// DeploymentState is how a deployment to an environment ended.
type DeploymentState string

// A deployment still going, torn down or never started is not shown, so only
// the two ways one can end are named.
const (
	DeploymentSucceeded DeploymentState = "success"
	DeploymentFailed    DeploymentState = "failed"
)

// MainBranchDeployment is the newest finished deployment to one environment.
// Matches components.schemas.MainBranchDeployment.
type MainBranchDeployment struct {
	Environment string          `json:"environment"`
	State       DeploymentState `json:"state"`
	// Tag is the tag that was deployed, empty when a branch or a bare commit was.
	Tag string `json:"tag,omitempty"`
	// SHA is the deployed commit, shortened to seven characters.
	SHA string `json:"sha"`
	// At is when the forge last reported on the deployment, nil when it didn't say.
	At *time.Time `json:"at"`
	// URL is the deployment's log page, only ever an http(s) address.
	URL string `json:"url,omitempty"`
	// Live is what the environment still runs after a failure, nil when
	// nothing earlier is known. Only set on a failed deployment.
	Live *MainBranchDeploymentLive `json:"live,omitempty"`
	// Behind is how many commits the default branch holds beyond what the
	// environment runs: the deployed commit, or for a failed deployment the
	// one still live. Zero when it is on the head, when nothing is known to be
	// live and when the forge couldn't compare, which a client doesn't show.
	Behind int `json:"behind,omitempty"`
	// LiveOID is the full id of the commit the environment runs, for the
	// comparison behind Behind. Never sent.
	LiveOID string `json:"-"`
	// HideID, Hidden and HiddenUntil are set on a failed one, when the
	// response is built.
	Hiding
}

// FailureID names one failure of one environment: the environment and when it
// failed, or where the forge gave no time, what was deployed. A failed
// deployment is hidden under Needs you by it.
func (d MainBranchDeployment) FailureID() string {
	switch {
	case d.At != nil:
		return d.Environment + "@" + d.At.UTC().Format(time.RFC3339)
	case d.SHA != "":
		return d.Environment + "@" + d.SHA
	default:
		return d.Environment + "@" + d.URL
	}
}

// MainBranchDeploymentLive is the deployment an environment still runs.
type MainBranchDeploymentLive struct {
	Tag string `json:"tag,omitempty"`
	SHA string `json:"sha"`
}

// MainBranch is one tracked repo and the CI status of its default branch.
// Matches components.schemas.MainBranch.
type MainBranch struct {
	Forge    Forge            `json:"forge"`
	FullName string           `json:"fullName"`
	URL      string           `json:"url"`
	Branch   string           `json:"branch"`
	Status   MainBranchStatus `json:"status"`
	// Commit is nil when the forge named no commit.
	Commit *MainBranchCommit `json:"commit"`
	// Tip is the commit the branch is at, empty when the source didn't say.
	// Commit is the newest one with CI, which can be older. A push is compared
	// with it, and it is never sent.
	Tip string `json:"-"`
	// CommitMayTrail is set by a source that can't say Tip and reads Commit
	// from the newest commit with a run: a push to another commit is then no
	// difference unless RunCommits has it. Never sent.
	CommitMayTrail bool `json:"-"`
	// RunCommits is the commits that source saw a run of on the branch, Commit's
	// included. A push to one of them can be disproved. Never sent.
	RunCommits []string `json:"-"`
	// FailingJobs names the failed jobs, or the failed workflow when its jobs
	// couldn't be read. Never nil: the contract promises an array.
	FailingJobs []string `json:"failingJobs"`
	// FinishedAt and DurationSeconds are nil while anything is running or
	// waiting, whatever Status says, and when the forge didn't say.
	FinishedAt      *time.Time `json:"finishedAt"`
	DurationSeconds *int       `json:"durationSeconds"`
	// RunURL is where to see the run on the forge, falling back to URL.
	RunURL string `json:"runUrl"`
	// AwaitingReview says Status reads awaiting approval for a deployment
	// review rather than a held run. Its notification comes from the delivery
	// that said so, not from the status. Never sent.
	AwaitingReview bool `json:"-"`
	// Approval is the runs of the newest commit the linked user can approve,
	// nil when there are none.
	Approval *Approval `json:"approval,omitempty"`
	// DeploymentApprovals are the waiting deployments the linked user can
	// approve, one line per run, whatever started it. A run that Approval or a
	// pull request's lists is left out when the rows are served.
	DeploymentApprovals []Approval `json:"deploymentApprovals,omitempty"`
	// Checks says how many of the checks of the commit the status is read from passed, are running,
	// are waiting and failed, tallied from what the status was worked out
	// from, so it costs no request. Always present, all zero when unknown.
	Checks CheckCounts `json:"checks"`
	// QueuedOnly is true while Status reads running and every unfinished check
	// waits for a runner (#6660). Set when the response is built, from the
	// same rule as a pull request's.
	QueuedOnly bool `json:"queuedOnly"`
	// Runs is what each run attempt on the newest commit did: the facts the
	// status and the counts above were worked out from, left for a page to fold
	// itself. Nil where the repo has no check.
	Runs []MainBranchRun `json:"runs,omitempty"`
	// LatestRelease is the repository's newest published release, nil when it
	// has none or the forge's read of it costs a request the refresh doesn't
	// make. Drafts and pre-releases never count.
	LatestRelease *MainBranchRelease `json:"latestRelease"`
	// Unreleased is nil when the branch holds nothing the latest release
	// lacks (or a comparison was refused, which is asked again after an hour), when there is no release, or when the forge wasn't asked
	// (Forgejo).
	Unreleased *MainBranchUnreleased `json:"unreleased,omitempty"`
	// Deployments is where the repository is deployed, one entry per
	// environment, failed ones first. Absent when it has none, when the forge
	// wasn't asked (Forgejo) or when the read was refused.
	Deployments []MainBranchDeployment `json:"deployments,omitempty"`
	// DeploymentsRead says the forge answered for Deployments, so an empty list
	// is an answer. Never sent.
	DeploymentsRead bool `json:"-"`
	// RegistryReleases are releases inferred, from a successful deployment, to
	// be published to PyPI or Packagist, which send no package event (#8442).
	RegistryReleases []PublishedPackage `json:"registryReleases,omitempty"`
	// Environments is what the repository's deployment environments hold, nil
	// when it has none. GitHub only.
	Environments *Environments `json:"environments,omitempty"`
	// EnvironmentsError is set when Environments is missing or old.
	EnvironmentsError EnvironmentsError `json:"environmentsError,omitempty"`
	// ScheduledFailures is each scheduled workflow whose newest finished run
	// failed. Set when a response is built, from what the server keeps, so a
	// row the board holds leaves it empty.
	ScheduledFailures []ScheduledFailure `json:"scheduledFailures,omitempty"`
	// MissedSchedules is set the same way.
	MissedSchedules []MissedScheduledRun `json:"missedSchedules,omitempty"`
	// InactiveSchedules is set the same way.
	InactiveSchedules []InactiveSchedule `json:"inactiveSchedules,omitempty"`
	// StaleSince is set on a row carried over from an earlier refresh because
	// its forge couldn't be read (#922): when it was last fetched. The API
	// derives the stale flag from it.
	StaleSince *time.Time `json:"staleSince"`
	// Advisories is the repository's open dependency advisories. Nil when no
	// source reads them for this forge; otherwise a known answer or an unknown
	// one, and unknown is never shown as a zero count.
	Advisories *Advisories `json:"advisories,omitempty"`
	// Rechecking is true while Status and Checks were read before a check
	// delivery the record proves reliable said they moved, and the branch is
	// being read again.
	Rechecking bool `json:"rechecking,omitempty"`
	// Visibility, Stars and Forks are the repository's, copied from its Repo
	// when a response is built. The Repo is their home, so a row the board
	// holds leaves them empty.
	Visibility Visibility `json:"visibility,omitempty"`
	Stars      int        `json:"stars,omitempty"`
	Forks      int        `json:"forks,omitempty"`
}

// MainBranchRun is the jobs of one run attempt on a default branch, shaped like
// the stream's run event without its subject. Matches
// components.schemas.MainBranchRun.
type MainBranchRun struct {
	RunID      int64 `json:"runId,omitempty"`
	RunAttempt int64 `json:"runAttempt,omitempty"`
	// Status, Conclusion, StartedAt and CompletedAt are what the forge reported
	// about the run attempt itself, each left out where it gave none.
	Status      CheckStatus     `json:"status,omitempty"`
	Conclusion  CheckConclusion `json:"conclusion,omitempty"`
	StartedAt   *time.Time      `json:"startedAt,omitempty"`
	CompletedAt *time.Time      `json:"completedAt,omitempty"`
	// JobsTruncated is set when the forge has more jobs for the run attempt than
	// Checks lists.
	JobsTruncated bool    `json:"jobsTruncated,omitempty"`
	Checks        []Check `json:"checks"`
}

// MainBranchRelease is a repository's latest release. Matches
// components.schemas.MainBranchRelease.
type MainBranchRelease struct {
	Tag string `json:"tag"`
	URL string `json:"url"`
}

// SortMainBranches orders rows by the default branch's newest commit, newest
// first, whatever the status (#1552): what just changed is at the top, and
// status is only a filter. A row with no commit time goes after every dated
// row. Ties and undated rows go by repo name, then forge, so the order is
// stable between refreshes.
func SortMainBranches(rows []MainBranch) {
	committedAt := func(r MainBranch) *time.Time {
		if r.Commit == nil {
			return nil
		}

		return r.Commit.CommittedAt
	}
	slices.SortStableFunc(rows, func(a, b MainBranch) int {
		ta, tb := committedAt(a), committedAt(b)
		switch {
		case ta != nil && tb == nil:
			return -1
		case ta == nil && tb != nil:
			return 1
		case ta != nil && tb != nil:
			if c := tb.Compare(*ta); c != 0 {
				return c
			}
		}
		if c := strings.Compare(a.FullName, b.FullName); c != 0 {
			return c
		}

		return strings.Compare(string(a.Forge), string(b.Forge))
	})
}

// MainBranchReader is implemented by a ForgeClient that can read the CI
// status of a repo's default branch — checked via a type assertion, the same
// optional-capability pattern WebhookChecker uses. GitHub doesn't implement it:
// its answer rides the repository query the refresh already makes. The caller
// fills Forge, FullName and URL; the reader fills the rest.
type MainBranchReader interface {
	ReadMainBranch(ctx context.Context, repo RepoRef) (MainBranch, error)
}

// markMainBranchesStale returns rows with StaleSince set where it is not yet,
// to since, so a row carried over twice keeps the time it was really fetched.
func markMainBranchesStale(rows []MainBranch, since time.Time) []MainBranch {
	out := slices.Clone(rows)
	for i := range out {
		if out[i].StaleSince == nil {
			at := since
			out[i].StaleSince = &at
		}
	}

	return out
}

// IsQueuedOnly is the queuedOnly fact for a default branch: it reads running
// and only waits for a runner. A branch held for approval keeps its own status.
func (m MainBranch) IsQueuedOnly() bool {
	return m.Status == MainBranchRunning && m.Checks.queuedOnly()
}
