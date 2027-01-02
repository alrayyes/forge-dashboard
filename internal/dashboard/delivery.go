package dashboard

import (
	"context"
	"slices"
	"strings"
)

// RepoChange is what one webhook delivery says moved in a repository. The
// forge's adapter reads it from the signed body.
type RepoChange struct {
	Forge Forge
	Repo  string
	// DefaultBranch is the repository's, as the delivery names it.
	DefaultBranch string
	// Facts is what happened. None means nothing the dashboard shows can move.
	Facts []Fact
	// UnlistedTag is the tag of a release no row can show as the latest one, a
	// draft or a pre-release. It matters only to a row showing that tag already.
	UnlistedTag string
	// Unfiltered marks a change the stored rows can't be matched against.
	Unfiltered bool
	// Relisted marks a change to which repositories there are, a rename or an
	// archive say. A scoped fetch can't take one off the board.
	Relisted bool
	// Deleted marks a Relisted change that says Repo no longer exists, so its
	// rows leave before the full refresh reads the forge.
	Deleted bool
	// Release is the release a release delivery carries, for the details dialog
	// to open from. Nil for any other delivery.
	Release *ReleaseDelivery
	// Item is the description a pull request or issue delivery carries, for the
	// details dialog to open from. Nil for any other delivery.
	Item *ItemDelivery
	// Counts is the star and fork counts a delivery states. Nil for any other
	// delivery.
	Counts *RepoCounts
	// Access is a deploy key, a collaborator or a public repository the owner
	// hasn't answered yet, to list under Needs you. Nil for any other delivery.
	Access *AccessChange
	// AccessGone is the ID of the access change a delivery undoes: a key
	// deleted, a collaborator removed, a repository made private again.
	AccessGone string
	// Package is a package version a delivery says was published. Nil for any
	// other delivery.
	Package *PublishedPackage
	// Opened is the secret or code scanning alert a delivery says was just
	// created. Nil for any other delivery.
	Opened *OpenedAlert
	// PackageGone is true when Package was deleted rather than published, so
	// the store drops that version.
	PackageGone bool
	// Milestone is the milestone a milestone delivery carries, as it now is.
	// Nil for any other delivery.
	Milestone *MilestoneDelivery
	// MilestonesStale says the delivery changed a milestone's issue counts
	// without stating them, so the repository's milestones are read again.
	MilestonesStale bool
	// ClosedPullRequest is the pull request a "closed" delivery carries, for
	// the list of recently closed ones. Nil for any other delivery, and for one
	// that says too little to list.
	ClosedPullRequest *ClosedPullRequest
	// QueueExit is a pull request leaving its merge queue without merging. Nil
	// for any other delivery.
	QueueExit *QueueExit
	// QueueMoved says the repository's merge queue changed, so the places the
	// other queued pull requests hold may have too.
	QueueMoved bool
}

// OnlyMilestone says the change carries a milestone and names no row, so the
// repository is read as for a delivery that was never translated.
func (c *RepoChange) OnlyMilestone() bool { return c.Milestone != nil && len(c.Facts) == 0 }

// allRepos is the debouncer's key for a refresh of everything. No repository's
// key can be the same: those all hold a slash.
const allRepos = "*"

// RefreshDebounced is the scheduled refresh asked for by a webhook delivery,
// held back and merged with others like it as RefreshRepoDebounced does for one
// repository. Nobody is waiting for it, so it leaves a forge at its reserve
// alone, for the schedule to read after the reset, and it may skip unchanged
// repositories. It reports false once the Aggregator's owner has ended.
func (a *Aggregator) RefreshDebounced(ctx context.Context) bool {
	return a.debounce.Submit(ctx, allRepos, func() { a.refreshBackground(ctx) })
}

// FactForgetter is a Source that remembers answers between reads, and can drop
// the ones a fact makes stale.
type FactForgetter interface {
	Forget(f Fact)
}

// Delivered has the sources forget what c made stale, then reports whether
// anything shown can have moved, and so whether the repository is worth
// fetching. Anything it can't rule out counts as moved.
func (a *Aggregator) Delivered(c RepoChange) bool {
	if c.Deleted {
		a.dropRepo(c.Forge, c.Repo)
	}
	a.recordDetailsDelivery(c)
	a.holdRelease(c)
	a.holdItem(c)
	a.stateCounts(c)
	for _, f := range c.Facts {
		a.forget(f)
	}
	for _, f := range c.Facts {
		a.reportDelivered(f)
	}
	if c.QueueExit != nil {
		a.queueExited(c.Forge, c.Repo, *c.QueueExit)
	}
	a.recordOpenedAlert(c)
	if a.heldArchived(c) {
		return false
	}
	// Only a read of everything lists the repositories again.
	if c.Relisted {
		return true
	}
	if a.announceSecretAlerts(c.Facts, c.Access != nil || c.AccessGone != "" || c.Package != nil || c.Release != nil) {
		return false
	}
	if len(c.Facts) == 0 {
		return c.OnlyMilestone()
	}
	if c.Unfiltered {
		return true
	}

	a.mu.RLock()
	defer a.mu.RUnlock()
	listed := slices.ContainsFunc(a.snap.Repos, func(r Repo) bool { return r.Forge == c.Forge && r.FullName == c.Repo })

	return !listed || slices.ContainsFunc(c.Facts, func(f Fact) bool { return a.moves(f, c) })
}

// announceSecretAlerts tells subscribers that a secret alert, a code scanning
// alert, a vulnerability report, an access change, a published package or a
// release (accessChanged is set for those last three) moved, and reports
// whether facts say nothing else: nothing on the board holds one, so a fetch
// would move nothing. The stream's needsYou event is how the page learns to
// read the list again, so a package or a release bumps the same revision and
// republishes, as an access change does.
func (a *Aggregator) announceSecretAlerts(facts []Fact, accessChanged bool) bool {
	isSecret := func(f Fact) bool {
		return f.Kind == FactSecretAlert || f.Kind == FactVulnerabilityReport || f.Kind == FactCodeScanningAlert || f.Kind == FactAccessChange || f.Kind == FactPackage
	}
	if !accessChanged && !slices.ContainsFunc(facts, isSecret) {
		return false
	}
	a.secretRevision.Add(1)
	a.Republish()

	return len(facts) > 0 && !slices.ContainsFunc(facts, func(f Fact) bool { return !isSecret(f) })
}

// forget has the sources of f's forge drop what f makes stale.
func (a *Aggregator) forget(f Fact) {
	for _, src := range a.sources {
		if forgetter, ok := src.(FactForgetter); ok && src.Forge() == f.Forge {
			forgetter.Forget(f)
		}
	}
}

// reportDelivered gives the board the fact f of a delivery, the way its kind is
// handled: applied once proven, or only remembered to be compared with a read.
func (a *Aggregator) reportDelivered(f Fact) {
	if comparedOnly(f.Kind) || f.Kind == FactCheck && a.checkFacts.trusted(f.Forge) {
		a.Report(f)
	}
	if f.statesSubject() {
		a.reportState(f)
	}
}

// moves reports whether f, part of c, can change a row of a repository the
// board lists.
func (b *board) moves(f Fact, c RepoChange) bool {
	switch f.Kind {
	case FactPush:
		return f.Branch == c.DefaultBranch || len(b.reach(f)) > 0
	case FactBranchRule:
		// No name, or a pattern: which branches it covers isn't worth working out.
		return f.Branch == "" || strings.ContainsAny(f.Branch, `*?[\`) || f.Branch == c.DefaultBranch || len(b.reach(f)) > 0
	case FactCheck:
		return len(b.reach(f)) > 0
	case FactRelease:
		return !b.releaseShown(f) && c.UnlistedTag == "" || slices.ContainsFunc(b.snap.MainBranches, func(m MainBranch) bool {
			return m.Forge == c.Forge && m.FullName == c.Repo && m.LatestRelease != nil && m.LatestRelease.Tag == c.UnlistedTag
		})
	default:
		return true
	}
}

// Delivery is one webhook delivery as a forge's adapter read it, in no forge's
// payload shape. What the delivery says comes from its signed body. ID, Event
// and Action are the forge's own words, kept to log and count a delivery by,
// and nothing branches on them outside the adapter.
type Delivery struct {
	ID     string
	Event  string
	Action string
	// Owner, Name and FullName are the repository's, all empty when the body
	// doesn't name one in full.
	Owner    string
	Name     string
	FullName string
	// Instance is the address of the self-hosted instance the repository lives
	// on, as the body writes it. Empty when the body doesn't say.
	Instance string
	// PullRequest is the number of the pull request the body is about, or 0.
	// Closed and Reopened say it left or came back.
	PullRequest int
	Closed      bool
	Reopened    bool
	// Class is what the delivery proves arrives. CheckCommit is the commit a
	// check delivery names.
	Class       EventClass
	CheckCommit string
	// RunCommit is the commit a workflow run delivery names. It says a commit's
	// checks may have changed, but proves no check delivery arrives, so it is
	// not a CheckCommit.
	RunCommit string
	// Change is what the body says moved. Nil leaves the delivery to be fetched.
	Change *RepoChange
	// UnnamedItems says the repo's issues or pull requests may have changed
	// though Change names none of them, so no kept read of them is current.
	UnnamedItems bool
	// InstallationID is the app installation the body says it was sent for, or
	// 0 when it names none, as a repository's own webhook doesn't.
	InstallationID int64
	// Installation is set for a delivery about an app installation, which is
	// not about a repository.
	Installation *InstallationEvent
	// Unknown is set for an event or action the adapter declares nothing about.
	Unknown *UnknownEvent
	// CheckFacts is what a check delivery says about its check, for comparing
	// with later reads. It shows nowhere. An unfinished one also has the sources
	// forget what they remember about its commit (RecordCheckFacts).
	CheckFacts []CheckFact
	// RunStart is what a delivery about a run says started it, for the run's
	// check facts. Nil when it doesn't say.
	RunStart *RunStart
	// Run is the state a workflow run delivery gives the run, for the run
	// ledger. Nil when the delivery isn't about a run or doesn't name its commit.
	Run *RunFact
	// WorkflowRun names the workflow a delivery reports a run of. Nil for any
	// other delivery.
	WorkflowRun *WorkflowRunSeen
	// Scheduled is the finished scheduled run a delivery reports. Nil for any
	// other delivery, and for a run that was cancelled or skipped.
	Scheduled *ScheduledRun
	// Approval is what the delivery says about a run that may need approving.
	// Nil for any other delivery.
	Approval *ApprovalSignal
}

// InstallationKind is what happened to an app installation.
type InstallationKind string

const (
	// InstallationCreated is a new installation.
	InstallationCreated InstallationKind = "created"
	// InstallationDeleted is an installation removed.
	InstallationDeleted InstallationKind = "deleted"
	// InstallationSuspended is an installation switched off.
	InstallationSuspended InstallationKind = "suspended"
	// InstallationUnsuspended is an installation switched back on.
	InstallationUnsuspended InstallationKind = "unsuspended"
	// InstallationPermissionsAccepted is the account accepting permissions the
	// App asked for.
	InstallationPermissionsAccepted InstallationKind = "permissionsAccepted"
	// InstallationRepositoriesChanged is a change to what an installation can
	// read.
	InstallationRepositoriesChanged InstallationKind = "repositoriesChanged"
	// InstallationUnchanged is anything the stored list doesn't change for.
	InstallationUnchanged InstallationKind = "unchanged"
)

// InstallationEvent is a delivery about an app installation. ID is 0 when the
// body can't be read.
type InstallationEvent struct {
	ID   int64
	Kind InstallationKind
}
