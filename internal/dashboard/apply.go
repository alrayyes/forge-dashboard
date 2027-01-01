package dashboard

import (
	"cmp"
	"maps"
	"slices"
	"time"
)

// A refresh changes the snapshot only through apply: what is stored, a read or
// a removal, and the time go in; the new board and what happened come out. It
// asks no forge, store or clock, so every rule about what a read may remove can
// be shown with plain values.
//
// Reads overlap, and one rule orders them: each takes a number from fetchSeq as
// it begins, and may not overwrite what a read with a larger number wrote.
// scopedSeq, polled, branchSeq and fullSeq remember who wrote what. A repo a
// full read listed only in part stays open whole to older reads (#5303).

// board is the snapshot and what the ordering rules need to keep with it.
type board struct {
	snap Snapshot

	// scopedSeq is, per repo, the fetchSeq of the newest scoped refresh merged
	// into the snapshot. A full refresh that started before it holds older data
	// for that repo and must not replace the newer (#966).
	scopedSeq map[repoKey]uint64
	// polled is scopedSeq for what a CI poll answered, per pull request: it
	// asked about nothing else, so a full refresh that started before it still
	// brings the rest of the repo (#5261). Keyed by pullRequestKey.
	polled map[string]pollAnswer
	// branchSeq is scopedSeq for the default branch row alone. A scoped refresh
	// whose branch read failed wrote no row, so it leaves this one behind and a
	// full read newer than the row on show can still replace it.
	branchSeq map[repoKey]uint64
	// fullSeq is, per forge, the fetchSeq of the newest full refresh that read
	// it. A scoped refresh that began before it read the forge before that
	// refresh did, so its rows must not replace the ones the full refresh wrote:
	// a pull request merged in between would come back as open. A forge that
	// was held back, skipped or failed has no entry advanced: nothing was read.
	// unread names the repos that refresh could not fully read, and which parts,
	// whose rows are old ones, so a scoped read of those parts stays welcome.
	fullSeq map[Forge]uint64
	unread  map[repoKey]unreadRepo
	// skipped names the repos that refresh did not ask about, being unchanged or
	// out of reach, so it answers no doubt about their rows. They are not unread:
	// that would change which scoped reads openParts accepts.
	skipped map[repoKey]bool

	// lastGood is when each forge last fetched successfully, so a failed
	// refresh can carry its data over and say how old it is (#922).
	lastGood map[Forge]time.Time
	// fullRead is when each forge last answered every repo it was asked for
	// (no repo or installation left unread), in a pass that asked it. A held,
	// missed or partial pass leaves it. It is what the snapshot cache stores.
	fullRead map[Forge]time.Time
	// freshest is when a scoped read last read a whole repo of each forge, for
	// FreshestReadAt. A later failure of the forge starts from its own
	// StaleSince, so an older entry here never shows.
	freshest map[Forge]time.Time
	// failStreak counts each forge's consecutive failed fetches
	// (ForgeFailureThreshold).
	failStreak map[Forge]int

	// settled holds pull requests a merge or close just succeeded on (#835),
	// keyed by settledKey. The forge can go on listing one as open for a
	// few seconds, so reads keep it off the board until the forge stops
	// listing it or settleWindow passes.
	settled      map[string]settledRemoval
	settleWindow time.Duration
	// deleted holds the repositories a forge said no longer exist
	// (keepDeletedOff).
	deleted map[repoKey]deletedRepo
	// approved holds the runs approved from here off older reads
	// (withoutApproved).
	approved map[approvedRunKey]approvalHold

	// held is the facts waiting for the row they are about to turn up.
	held []heldFact
	// pending is the facts waiting to be compared with a later read.
	pending []pendingFact
	// compared is the push last compared for each branch, so a late or repeated
	// delivery of it is not compared again.
	compared []pendingFact
	// comparedReleases is the release last compared for each repository, kept
	// apart from the pushes so neither bounds the other.
	comparedReleases []pendingFact
	// comparedRemovals is the removal compared last for each tag of each
	// repository, in a room of its own.
	comparedRemovals []pendingFact
	// comparedAdvisories is the alert statement compared last for each alert,
	// in a room of its own too.
	comparedAdvisories []pendingFact
	// comparedRules is the rule statement compared last for each rule.
	comparedRules []pendingFact
	// comparedVisibilities is the visibility compared last for each repository.
	comparedVisibilities []pendingFact
	// statedVisibility is the visibility a delivery stated for each repository,
	// until a full read begun after it answers.
	statedVisibility map[repoKey]statedAs
	// statedCounts is the same for the star and fork counts.
	statedCounts map[repoKey]statedCounts
	// comparedPullRequestLabels is the label set compared last for each pull
	// request, and comparedIssueLabels the same for each issue, so neither bounds
	// the other.
	comparedPullRequestLabels, comparedIssueLabels []pendingFact
	// comparedStates is the state compared last for each pull request, and
	// comparedIssueStates the same for each issue, so neither bounds the other.
	comparedStates, comparedIssueStates []pendingFact
	// comparedComments is the newest comment compared with each issue.
	comparedComments []pendingFact
	// comparedPullRequestTitles is the title compared last for each pull request,
	// and comparedIssueTitles the same for each issue, so neither bounds the
	// other.
	comparedPullRequestTitles, comparedIssueTitles []pendingFact
	// shownTitles is the title a proven delivery put on each subject's row, so
	// that a read begun before it can't take it back.
	shownTitles map[titleSubject]pendingFact
	// queueSeen and queueDrops are the merge queue's memory (keepQueuePlaces).
	queueSeen  map[queueKey]queueSeen
	queueDrops map[queueKey]queueDrop
	// shownLabels is the label set a proven delivery put on each subject's row,
	// kept for the same reason.
	shownLabels map[labelSubject]pendingFact
	// shownComments is the newest comment a proven delivery gave each pull
	// request, kept for the same reason and so a repeat is not shown again.
	shownComments map[string]pendingFact
	// verdicts is what review deliveries said last of each pull request, and
	// whether a request for changes is kept against older reads.
	verdicts map[string]latestVerdict
	// openedThreads is the reopened review threads shown on a row, keyed as
	// verdicts is.
	openedThreads map[string]openedThread
	// shownReleases is the release a proven delivery put on each repository's
	// row, kept for the same reason.
	shownReleases map[repoKey]pendingFact
	// rechecking is the pull requests and main branches a trusted fact made
	// doubtful, keyed by pullRequestKey (number 0 for a main branch), until a
	// later read replaces them. A check, a push to a pull request's head or base
	// branch and a review that states a verdict set it, once the forge's
	// comparisons of that kind are proven; only a check marks a main branch.
	rechecking map[string]recheck
	// stored is the latest releases of the forges whose rows take them from the
	// releases store. It is replaced, never edited, like stacks.
	stored releasesStored
	// stacks is what merged out of stacks that still have an open pull request.
	// Its slice is replaced, never edited, so clone needs no copy of it.
	stacks StackHistory
}

func newBoard() board {
	return board{
		snap:          newEmptySnapshot(),
		scopedSeq:     make(map[repoKey]uint64),
		polled:        make(map[string]pollAnswer),
		branchSeq:     make(map[repoKey]uint64),
		fullSeq:       make(map[Forge]uint64),
		unread:        make(map[repoKey]unreadRepo),
		skipped:       make(map[repoKey]bool),
		lastGood:      make(map[Forge]time.Time),
		fullRead:      make(map[Forge]time.Time),
		freshest:      make(map[Forge]time.Time),
		failStreak:    make(map[Forge]int),
		settled:       make(map[string]settledRemoval),
		settleWindow:  defaultSettleWindow,
		deleted:       make(map[repoKey]deletedRepo),
		rechecking:    make(map[string]recheck),
		shownTitles:   make(map[titleSubject]pendingFact),
		queueSeen:     make(map[queueKey]queueSeen),
		queueDrops:    make(map[queueKey]queueDrop),
		shownLabels:   make(map[labelSubject]pendingFact),
		shownComments: make(map[string]pendingFact),
		verdicts:      make(map[string]latestVerdict),
		openedThreads: make(map[string]openedThread),
		shownReleases: make(map[repoKey]pendingFact),

		statedVisibility: make(map[repoKey]statedAs),
		statedCounts:     make(map[repoKey]statedCounts),
	}
}

// clone is b with maps of its own. The snapshot's slices are shared: they are
// never edited in place.
func (b board) clone() board {
	b.scopedSeq = maps.Clone(b.scopedSeq)
	b.polled = maps.Clone(b.polled)
	b.branchSeq = maps.Clone(b.branchSeq)
	b.fullSeq = maps.Clone(b.fullSeq)
	b.unread = maps.Clone(b.unread)
	b.skipped = maps.Clone(b.skipped)
	b.lastGood = maps.Clone(b.lastGood)
	b.fullRead = maps.Clone(b.fullRead)
	b.freshest = maps.Clone(b.freshest)
	b.failStreak = maps.Clone(b.failStreak)
	b.settled = maps.Clone(b.settled)
	b.approved = maps.Clone(b.approved)
	b.deleted = maps.Clone(b.deleted)
	b.rechecking = maps.Clone(b.rechecking)
	b.shownTitles = maps.Clone(b.shownTitles)
	b.queueSeen = maps.Clone(b.queueSeen)
	b.queueDrops = maps.Clone(b.queueDrops)
	b.shownLabels = maps.Clone(b.shownLabels)
	b.shownComments = maps.Clone(b.shownComments)
	b.verdicts = maps.Clone(b.verdicts)
	b.openedThreads = maps.Clone(b.openedThreads)
	b.shownReleases = maps.Clone(b.shownReleases)
	b.statedVisibility = maps.Clone(b.statedVisibility)
	b.statedCounts = maps.Clone(b.statedCounts)

	return b
}

// pollAnswer is a pull request a CI poll answered for, open or closed, and the
// fetchSeq of that poll.
type pollAnswer struct {
	repo repoKey
	seq  uint64
}

// change is one thing that can happen to a board.
type change interface {
	// whileBehind is the change as made while the named forges have a read
	// left behind, each with that read's number.
	whileBehind(behind map[Forge]uint64) change
	// whileOpen is the change as made while the named forges have a read
	// open, each with the oldest one's number: any read begun and not yet put
	// on the board, where behind has only the ones a pass left (#5308).
	whileOpen(open map[Forge]uint64) change
}

// forgeRead is what one forge answered in a full or late read.
type forgeRead struct {
	forge  Forge
	result Result
	// asked and missed are those of sourceResult. waiting marks a read still
	// running behind the pass, which answered nothing.
	asked, missed, waiting bool
	notes                  healthNotes
}

// healthNotes is what is put on a forge's health that no read answers.
type healthNotes struct {
	dependabotBlocked, rerunBlocked string
	providerAsked                   bool
	providerStatus                  *ProviderStatus
}

// fullRead is a full refresh, one entry per forge.
type fullRead struct {
	seq    uint64
	forges []forgeRead
	behind map[Forge]uint64
	open   map[Forge]uint64
}

// lateRead is one forge's part of a full refresh, answered after the pass.
type lateRead struct {
	seq    uint64
	read   forgeRead
	behind map[Forge]uint64
	open   map[Forge]uint64
}

// repoRead is a scoped refresh: everything the forge lists for one repo.
type repoRead struct {
	forge        Forge
	seq          uint64
	fullName     string
	pullRequests []PullRequest
	issues       []Issue
	// branch is the default branch row, nil to leave it as it is. branchOK is
	// false when reading it failed: the repo's stale mark then stays, since
	// the branch row is still the old one.
	branch   *MainBranch
	branchOK bool
	behind   map[Forge]uint64
	open     map[Forge]uint64
}

// branchRead is a read of one repo's default branch alone: the row is replaced
// and nothing else of the repo moves.
type branchRead struct {
	forge    Forge
	seq      uint64
	fullName string
	branch   MainBranch
	behind   map[Forge]uint64
	open     map[Forge]uint64
}

// pollRead is a CI poll: each answered pull request replaces its old row and
// each closed one leaves, while the repo's other pull requests, its issues and
// its main branch stay as they were.
type pollRead struct {
	forge  Forge
	seq    uint64
	result PendingResult
	behind map[Forge]uint64
	open   map[Forge]uint64
}

// removal is a merge or close that succeeded, and reopening takes it back.
type removal struct {
	forge  Forge
	repo   string
	number int
	// issue says it is an issue that closed, not a pull request.
	issue bool
	// merged says a pull request merged, as opposed to closed, so the stack it
	// was in counts it.
	merged bool
	// seq is the number of the newest fetch begun when the removal was learnt of.
	seq uint64
}

type reopening removal

func (c fullRead) whileOpen(open map[Forge]uint64) change {
	c.open = open

	return c
}

func (c fullRead) whileBehind(behind map[Forge]uint64) change {
	c.behind = behind

	return c
}

func (c lateRead) whileOpen(open map[Forge]uint64) change {
	c.open = open

	return c
}

func (c lateRead) whileBehind(behind map[Forge]uint64) change {
	c.behind = behind

	return c
}

func (c repoRead) whileOpen(open map[Forge]uint64) change {
	c.open = open

	return c
}

func (c repoRead) whileBehind(behind map[Forge]uint64) change {
	c.behind = behind

	return c
}

func (c branchRead) whileOpen(open map[Forge]uint64) change {
	c.open = open

	return c
}

func (c branchRead) whileBehind(behind map[Forge]uint64) change {
	c.behind = behind

	return c
}

func (c pollRead) whileOpen(open map[Forge]uint64) change {
	c.open = open

	return c
}

func (c pollRead) whileBehind(behind map[Forge]uint64) change {
	c.behind = behind

	return c
}

func (c removal) whileBehind(map[Forge]uint64) change   { return c }
func (c reopening) whileBehind(map[Forge]uint64) change { return c }
func (c removal) whileOpen(map[Forge]uint64) change     { return c }
func (c reopening) whileOpen(map[Forge]uint64) change   { return c }

// effects is what applying a change did.
type effects struct {
	// wrote is false when the change left the snapshot as it was.
	wrote bool
	// asRead is the pull requests of a full or late read before newer scoped
	// rows are put back over them, which is what the requests made through
	// this app are moved along by.
	asRead []PullRequest
	// coveredForges and coveredRepos are what the change answered for.
	coveredForges map[Forge]bool
	coveredRepos  map[repoKey]bool
	// overtaken names the repos whose read a newer full refresh made too old.
	overtaken []string
	// fetch is what a fact says needs fetching. A read asks for nothing.
	fetch []Item
	// compared is what a read says of the facts it was set against.
	compared []Comparison
	// withdrawn is the differences a delivery explains, which were counted
	// already and are to be taken back.
	withdrawn []Comparison
	// branches is what a read did to a default branch row it carried.
	branches []branchOutcome
}

// covers reports whether the change answered for repo on forge.
func (e effects) covers(forge Forge, repo string) bool {
	return e.coveredForges[forge] || e.coveredRepos[repoKey{forge, repo}]
}

// apply is b after c happened at the time at. b is left as it was.
func apply(b board, c change, at time.Time) (board, effects) {
	next := b.clone()
	var eff effects
	switch c := next.withoutApproved(c, at).(type) {
	case fullRead:
		eff = next.applyFull(c, at)
	case lateRead:
		eff = next.applyLate(c, at)
	case repoRead:
		eff = next.applyRepo(c, at)
	case pollRead:
		eff = next.applyPoll(c, at)
	case branchRead:
		eff = next.applyBranch(c, at)
	case removal:
		eff = next.applyRemoval(c, at)
	case reopening:
		delete(next.settled, settledKey(c.forge, c.repo, c.number))
	case factArrived:
		eff = next.applyFact(c, at)
	case countsStated:
		eff = next.applyCounts(c)
	case rereadAsked:
		eff.wrote = next.markRechecking(factArrived{fact: Fact{Forge: c.forge}, seq: c.seq}, c.items, at)
	default:
		eff.wrote = next.applyOwn(c, at)
	}
	// Last two, so they go over the rows the change wrote.
	next.keepDeletedOff(c, at)
	eff.wrote = next.showStoredReleases() || eff.wrote
	// A snapshot is never dated before the one it replaces. A stream drops a
	// snapshot older than the newest it has sent, and a writer takes its time
	// before it takes the lock, so another can stamp a later one in between;
	// a clock that steps back does the same. Every writer comes through here
	// under the aggregator's lock, so this is the one place that keeps the
	// stamps in the order the snapshots are swapped in.
	if next.snap.GeneratedAt.Before(b.snap.GeneratedAt) {
		next.snap.GeneratedAt = b.snap.GeneratedAt
	}
	next.dropHeld(at, func(heldFact) bool { return false })
	next.compareFacts(at, func(pendingFact) (factAnswer, bool) { return factAnswer{}, false })
	next.settleRechecking(at)
	next.pruneShown(at)
	next.snap.Forges = withFreshness(next.snap.Forges, next.snap.Repos, next.freshest)

	return next, eff
}

// pruneShown forgets what was shown, and the merge queue's memory, once it is
// pendingLife old.
func (b *board) pruneShown(at time.Time) {
	maps.DeleteFunc(b.shownTitles, func(_ titleSubject, p pendingFact) bool { return at.Sub(p.at) >= pendingLife })
	maps.DeleteFunc(b.queueSeen, func(_ queueKey, s queueSeen) bool { return at.Sub(s.at) >= pendingLife })
	maps.DeleteFunc(b.queueDrops, func(_ queueKey, d queueDrop) bool { return at.Sub(d.at) >= pendingLife })
	maps.DeleteFunc(b.shownLabels, func(_ labelSubject, p pendingFact) bool { return at.Sub(p.at) >= pendingLife })
	maps.DeleteFunc(b.shownComments, func(_ string, p pendingFact) bool { return at.Sub(p.at) >= pendingLife })
	maps.DeleteFunc(b.verdicts, func(_ string, p latestVerdict) bool { return at.Sub(p.at) >= pendingLife })
	maps.DeleteFunc(b.openedThreads, func(_ string, p openedThread) bool { return at.Sub(p.at) >= pendingLife })
	maps.DeleteFunc(b.shownReleases, func(_ repoKey, p pendingFact) bool { return at.Sub(p.at) >= pendingLife })
}

// applyOwn applies a change this server made itself, which no forge read
// answered, and says whether a row changed.
func (b *board) applyOwn(c change, at time.Time) bool {
	switch c := c.(type) {
	case releasesStored:
		b.stored = c
	case runApproved:
		return b.dropApproval(c, at)
	case repoDeleted:
		return b.applyRepoDeleted(c, at)
	}

	return false
}

// settle is r's part of a refresh as the snapshot should show it, noting in b
// when the forge was read and how often it has failed, in readForges the forge
// that was read and in unread the repos it could not read.
func (b *board) settle(r forgeRead, behind map[Forge]uint64, at time.Time, readForges map[Forge]bool, unread map[repoKey]FailedRepo) Result {
	if r.waiting {
		_, left := behind[r.forge]

		return heldWhileReading(left, b.snap, b.lastGood, r.forge)
	}

	res := settleOrHold(r.result, r.asked, r.missed, b.snap, b.lastGood, b.failStreak, at.UTC(), readForges, unread, r.forge)
	res.Health.Failure = b.failureOf(r, at.UTC())
	if readForges[r.forge] && len(r.result.FailedRepos) == 0 && len(r.result.Health.FailedInstallations) == 0 {
		b.fullRead[r.forge] = at.UTC()
	}

	return res
}

// failureOf is the failure to report for forge once r has been settled, so
// after its streak was counted. A read that neither asked nor missed says
// nothing new, so the one on show stays.
func (b *board) failureOf(r forgeRead, at time.Time) *ForgeFailure {
	switch {
	case !r.asked && !r.missed:
		earlier, _ := healthOf(b.snap, r.forge)

		return earlier.Failure
	case r.result.Health.Reachable:
		return nil
	}
	failure := &ForgeFailure{Path: pathOf(r), At: at, Consecutive: b.failStreak[r.forge], Request: FailedRequestRefresh}
	// A deadline or a skipped pass is built by the aggregator and carries no
	// Failed, so only a read that ended in a failure says what it asked.
	if r.result.Failed != nil {
		failure.Request = cmp.Or(r.result.Failed.Request, FailedRequestRefresh)
		failure.Fault = r.result.Failed.Fault
	}
	if readAt, ok := b.lastGood[r.forge]; ok {
		failure.LastReadAt = &readAt
	}

	return failure
}

// pathOf is how the failed or missed read r came to nothing.
func pathOf(r forgeRead) FetchPath {
	switch {
	case !r.missed:
		return FetchPathError
	case r.asked:
		return FetchPathDeadline
	default:
		return FetchPathSkipped
	}
}

// noted is res with the notes of its read on its health.
func noted(res Result, notes healthNotes) Result {
	res.Health.DependabotCommandsBlocked = notes.dependabotBlocked
	res.Health.RerunChecksBlocked = notes.rerunBlocked
	res.Health.Blocks = nil
	if notes.dependabotBlocked != "" {
		res.Health.Blocks = []Blocked{{Code: ActionDependabotUnavailable, Message: notes.dependabotBlocked}}
	}
	if notes.providerAsked && providerCouldBeBehind(res.Health) {
		res.Health.ProviderStatus = notes.providerStatus
	}

	return res
}

func (b *board) applyFull(c fullRead, at time.Time) effects {
	previous := b.snap
	readForges := make(map[Forge]bool)
	unread := make(map[repoKey]FailedRepo)
	listed := make(map[Forge]forgeRead, len(c.forges))
	// A scoped refresh since the read ended may have set a later time (#4108).
	good := maps.Clone(b.lastGood)
	var notRead []Forge

	snap := newEmptySnapshot()
	snap.GeneratedAt = at.UTC()
	for _, r := range c.forges {
		snap.add(noted(b.settle(r, c.behind, at, readForges, unread), r.notes))
		listed[r.forge] = r
		if r.waiting {
			notRead = append(notRead, r.forge)
		}
	}

	b.keepLaterGood(good)

	covered := reachableForges(snap.Forges)
	for _, forge := range notRead {
		delete(covered, forge)
	}
	snap.PullRequests, snap.Issues = b.withoutHeld(snap.PullRequests, snap.Issues, c.seq, listedBy(listed), c.behind, c.open, at)
	asRead := slices.Clone(snap.PullRequests)
	b.stacks.Annotate(snap.PullRequests)
	sortByRecency(snap.PullRequests, snap.Issues)
	gone := goneRepos(snap.Repos, readForges)
	branches := b.readBranchOutcomes(snap.MainBranches, c.seq, readForges, unread, gone)
	b.snap = b.keepNewerPolls(b.keepNewerScopedRepos(snap, previous, c.seq, gone), previous, c.seq, gone)
	// Only now are the rows a newer poll or scoped read kept back on the board,
	// so only now can what no open pull request reaches be forgotten.
	b.stacks = b.stacks.Annotate(b.snap.PullRequests)
	b.keepStatedVisibilities(c.seq, readForges)
	b.keepShownReleases(c.seq, readForges, at)
	b.keepStatedCounts(c.seq, readForges)
	b.noteFullRead(c.seq, readForges, unread)
	for _, r := range c.forges {
		b.noteSkipped(r, readForges)
	}
	b.dropHeldAfterFull(c, at)
	compared := b.compareFacts(at, func(p pendingFact) (factAnswer, bool) {
		for _, r := range c.forges {
			if r.forge == p.fact.Forge {
				return r.answerOf(p, c.seq)
			}
		}

		return factAnswer{}, false
	})

	return effects{wrote: true, asRead: asRead, coveredForges: covered, compared: compared, branches: branches}
}

// readBranchOutcomes is what a full or late read did to the default branch rows
// it carried: wrote each, or was dropped because a scoped read begun after it
// had already written it. A row of a forge the pass didn't read, or whose branch
// the read couldn't fetch, is an old one carried over, not a read.
func (b *board) readBranchOutcomes(rows []MainBranch, seq uint64, readForges map[Forge]bool, unread map[repoKey]FailedRepo, gone func(repoKey) bool) []branchOutcome {
	// keepNewerScopedRepos puts a newer branch row back only when some scoped
	// refresh is newer than the read, so this is the same test.
	kept := len(b.scopedSince(gone, seq)) > 0
	var outcomes []branchOutcome
	for _, row := range rows {
		key := repoKey{row.Forge, row.FullName}
		if !readForges[row.Forge] || unread[key].MainBranch || gone(key) {
			continue
		}
		outcomes = append(outcomes, branchOutcome{key: key, discarded: kept && b.branchSeq[key] > seq})
	}

	return outcomes
}

// applyLate is applyFull for one forge: it replaces that forge's part of the
// snapshot and leaves the rest as it is. A read a newer full refresh has
// overtaken changes nothing.
func (b *board) applyLate(c lateRead, at time.Time) effects {
	forge := c.read.forge
	if b.fullSeq[forge] > c.seq {
		return effects{}
	}
	previous := b.snap
	readForges := make(map[Forge]bool)
	unread := make(map[repoKey]FailedRepo)
	good := maps.Clone(b.lastGood)
	r := noted(b.settle(c.read, c.behind, at, readForges, unread), c.read.notes)
	b.keepLaterGood(good)
	covered := map[Forge]bool{forge: r.Health.Reachable}

	r.PullRequests, r.Issues = b.withoutHeld(slices.Clone(r.PullRequests), slices.Clone(r.Issues), c.seq, listedBy(map[Forge]forgeRead{forge: c.read}), c.behind, c.open, at)
	snap := replaceForge(previous, forge, r)
	snap.GeneratedAt = at.UTC()
	asRead := slices.Clone(snap.PullRequests)
	gone := goneRepos(snap.Repos, readForges)
	branches := b.readBranchOutcomes(r.MainBranches, c.seq, readForges, unread, gone)
	snap = b.keepNewerPolls(b.keepNewerScopedRepos(snap, previous, c.seq, gone), previous, c.seq, gone)
	b.stacks = b.stacks.Annotate(snap.PullRequests)
	sortByRecency(snap.PullRequests, snap.Issues)
	b.snap = snap
	b.keepStatedVisibilities(c.seq, readForges)
	b.keepShownReleases(c.seq, readForges, at)
	b.keepStatedCounts(c.seq, readForges)
	b.noteFullRead(c.seq, readForges, unread)
	b.noteSkipped(c.read, readForges)
	b.dropHeld(at, func(h heldFact) bool { return h.fact.Forge == forge && c.read.droppedBy(h, c.seq) })
	compared := b.compareFacts(at, func(p pendingFact) (factAnswer, bool) { return c.read.answerOf(p, c.seq) })

	return effects{wrote: true, asRead: asRead, coveredForges: covered, compared: compared, branches: branches}
}

// keepLaterGood folds good into lastGood, per forge, keeping the later time.
func (b *board) keepLaterGood(good map[Forge]time.Time) {
	for forge, at := range good {
		if at.After(b.lastGood[forge]) {
			b.lastGood[forge] = at
		}
	}
}

// keepNewerPolls is snap with each pull request a CI poll answered for after
// the fetch numbered seq began as current has it: the poll's row, or gone when
// the poll found it closed. Every other row is snap's. A row of a repo gone
// says the full read no longer lists has no place to return to (#5175); gone is
// nil for a scoped read.
func (b board) keepNewerPolls(snap, current Snapshot, seq uint64, gone func(repoKey) bool) Snapshot {
	newer := func(pr PullRequest) bool {
		return b.polled[pullRequestKey(pr.Forge, pr.Repo, pr.Number)].seq > seq
	}
	prs := slices.DeleteFunc(slices.Clone(snap.PullRequests), newer)
	for _, pr := range current.PullRequests {
		if newer(pr) && (gone == nil || !gone(repoKey{pr.Forge, pr.Repo})) {
			prs = append(prs, pr)
		}
	}
	snap.PullRequests = prs
	b.stacks.Annotate(snap.PullRequests)
	sortByRecency(snap.PullRequests, snap.Issues)

	return snap
}

// noteFullRead records which forges the full refresh with sequence number seq
// read, and which parts of which of their repos it could not. It forgets the
// poll answers older than it on those forges: an older read of them is now
// dropped whole. A repo whose pull requests it could not list stays open to
// older reads of them, so its answers are kept until the next full read of the
// forge, those older than the last full read to list them going.
func (b *board) noteFullRead(seq uint64, readForges map[Forge]bool, unread map[repoKey]FailedRepo) {
	maps.DeleteFunc(b.polled, func(_ string, a pollAnswer) bool {
		before := seq
		if unread[a.repo].PullRequests {
			before = b.pullsOpenFrom(a.repo)
		}

		return readForges[a.repo.forge] && a.seq < before
	})
	next := make(map[repoKey]unreadRepo, len(unread))
	for key, failed := range unread {
		next[key] = b.unread[key].after(failed, b.fullSeq[key.forge])
	}
	for forge := range readForges {
		b.fullSeq[forge] = max(b.fullSeq[forge], seq)
	}
	for key := range b.unread {
		if readForges[key.forge] {
			delete(b.unread, key)
		}
	}
	maps.Copy(b.unread, next)
}

// noteSkipped replaces what is known of the repos r's forge skipped, if it was
// read at all.
func (b *board) noteSkipped(r forgeRead, readForges map[Forge]bool) {
	if !readForges[r.forge] {
		return
	}
	maps.DeleteFunc(b.skipped, func(key repoKey, _ bool) bool { return key.forge == r.forge })
	for _, name := range r.result.Unchanged {
		b.skipped[repoKey{r.forge, name}] = true
	}
}

// pullsOpenFrom is the seq from which a read may still write key's pull
// requests, that of the last full read to list them (#5478).
func (b *board) pullsOpenFrom(key repoKey) uint64 {
	if p := b.unread[key].pulls; p.failed {
		return p.since
	}

	return b.fullSeq[key.forge]
}

// unreadPart is one part of a repo a full read could not read: the part is open
// to a read begun at or after since, the last full read that did list it (#5303).
type unreadPart struct {
	failed bool
	since  uint64
}

// unreadRepo is the parts of a repo the newest full read could not read.
type unreadRepo struct{ pulls, issues, branch unreadPart }

// after is the parts a full read that could not read failed leaves unread.
// lastFull is the newest full read before it: a part that read could not list
// was last listed by that one, unless an earlier failure had it so already.
func (u unreadRepo) after(failed FailedRepo, lastFull uint64) unreadRepo {
	next := func(was unreadPart, failed bool) unreadPart {
		switch {
		case !failed:
			return unreadPart{}
		case was.failed:
			return was
		default:
			return unreadPart{failed: true, since: lastFull}
		}
	}

	return unreadRepo{next(u.pulls, failed.PullRequests), next(u.issues, failed.Issues), next(u.branch, failed.MainBranch)}
}

// parts says which parts of a repo a read begun at seq may still write: those
// the last full read of the forge did not list, from the one that did, and all
// of them when it is no newer than that read.
func (b *board) openParts(forge Forge, repo string, seq uint64) openParts {
	u := b.unread[repoKey{forge, repo}]
	open := func(p unreadPart) bool {
		return seq >= b.fullSeq[forge] || p.failed && seq >= p.since
	}

	return openParts{open(u.pulls), open(u.issues), open(u.branch)}
}

// openParts is the parts of a repo a read may write.
type openParts struct{ pulls, issues, branch bool }

func (o openParts) any() bool { return o.pulls || o.issues || o.branch }

// within is c with each part o shuts it from replaced by what the board holds:
// a full read newer than c listed it (#5303).
func (c repoRead) within(o openParts, snap Snapshot) repoRead {
	in := func(f Forge, repo string) bool { return f == c.forge && repo == c.fullName }
	if !o.pulls {
		c.pullRequests = slices.DeleteFunc(slices.Clone(snap.PullRequests), func(pr PullRequest) bool { return !in(pr.Forge, pr.Repo) })
	}
	if !o.issues {
		c.issues = slices.DeleteFunc(slices.Clone(snap.Issues), func(i Issue) bool { return !in(i.Forge, i.Repo) })
	}
	if !o.branch {
		c.branch = nil
		c.branchOK = true
	}

	return c
}

// applyRepo writes the repo's rows as c read them, but for the pull requests a
// poll begun after c has answered for. A read older than a scoped read of the
// repo already written changes nothing.
func (b *board) applyRepo(c repoRead, at time.Time) effects {
	open := b.openParts(c.forge, c.fullName, c.seq)
	if !open.any() {
		return effects{overtaken: []string{c.fullName}}
	}
	key := repoKey{c.forge, c.fullName}
	if b.scopedSeq[key] > c.seq {
		return effects{branches: branchOutcomes(c.branch != nil, key, true)}
	}
	previous := b.snap
	c = c.within(open, previous)
	b.mergeRepoRows(c.forge, c.fullName, c.seq, c.branch, slices.Clone(c.pullRequests), slices.Clone(c.issues), func(f Forge, repo string, issue bool) bool {
		return f == c.forge && repo == c.fullName && (open.pulls && !issue || open.issues && issue)
	}, c.behind, c.open, at)
	b.snap = b.keepNewerPolls(b.snap, previous, c.seq, nil)
	b.scopedSeq[key] = c.seq
	if c.branch != nil {
		b.branchSeq[key] = c.seq
		b.keepShownRelease(key, c.seq, at)
	}
	// The repo's rows are this read's now, not an earlier poll's.
	maps.DeleteFunc(b.polled, func(_ string, a pollAnswer) bool { return a.repo == key && a.seq < c.seq })
	fetched := map[string]bool{}
	if c.branchOK {
		fetched[c.fullName] = true
	}
	b.finishScoped(c.forge, fetched, at)
	b.dropHeld(at, func(h heldFact) bool {
		return open.pulls && c.branchOK && h.fact.Forge == c.forge && h.fact.Repo == c.fullName &&
			unnamed(h, c.seq, c.pullRequests, mainBranchesOf(b.snap.MainBranches, c.forge))
	})

	return effects{
		wrote: true, coveredRepos: map[repoKey]bool{{c.forge, c.fullName}: true}, compared: b.compareFactsWith(c, open, at),
		branches: branchOutcomes(c.branch != nil, key, false),
	}
}

// applyBranch replaces the repo's default branch row with the one c read, unless
// a full read of its forge that began later listed it already, or a newer read
// of the row has been written.
func (b *board) applyBranch(c branchRead, at time.Time) effects {
	if !b.openParts(c.forge, c.fullName, c.seq).branch {
		return effects{overtaken: []string{c.fullName}}
	}
	key := repoKey{c.forge, c.fullName}
	if b.branchSeq[key] > c.seq {
		return effects{branches: []branchOutcome{{key: key, discarded: true}}}
	}
	b.snap.MainBranches = withMainBranch(b.snap.MainBranches, c.forge, c.fullName, &c.branch)
	b.snap.GeneratedAt = at.UTC()
	b.branchSeq[key] = c.seq
	b.keepShownRelease(key, c.seq, at)

	return effects{wrote: true, branches: []branchOutcome{{key: key}}}
}

// mainBranchesOf is forge's rows of rows.
func mainBranchesOf(rows []MainBranch, forge Forge) []MainBranch {
	return slices.DeleteFunc(slices.Clone(rows), func(m MainBranch) bool { return m.Forge != forge })
}

// applyPoll leaves a repo alone that a newer scoped refresh has written since
// the poll began, and a pull request a newer poll has answered for: those
// fetches are fresher than this poll's answer.
func (b *board) applyPoll(c pollRead, at time.Time) effects {
	repos, replaced, closed := b.pollAnswers(c)

	eff := effects{coveredRepos: make(map[repoKey]bool)}
	for _, repo := range slices.Sorted(maps.Keys(repos)) {
		if !b.openParts(c.forge, repo, c.seq).pulls {
			eff.overtaken = append(eff.overtaken, repo)

			continue
		}
		if b.scopedSeq[repoKey{c.forge, repo}] > c.seq {
			continue
		}
		var issues []Issue
		for _, i := range b.snap.Issues {
			if i.Forge == c.forge && i.Repo == repo {
				issues = append(issues, i)
			}
		}
		key := repoKey{c.forge, repo}
		prs := repoPullRequestsAfter(b.snap, c.forge, repo, replaced, closed)
		b.notePolled(key, c.seq, prs, replaced, closed)
		// The poll listed nothing, so it ends no removal hold.
		b.mergeRepoRows(c.forge, repo, c.seq, nil, prs, issues, func(Forge, string, bool) bool { return false }, c.behind, c.open, at)
		eff.coveredRepos[key] = true
		eff.wrote = true
	}
	if eff.wrote {
		b.finishScoped(c.forge, nil, at)
	}

	return eff
}

// pollAnswers is what c answered that no newer poll has: the repos it speaks
// of, the open pull requests by key, and each closed one's repository.
func (b *board) pollAnswers(c pollRead) (repos map[string]struct{}, replaced map[string]PullRequest, closed map[string]string) {
	repos, replaced, closed = make(map[string]struct{}), make(map[string]PullRequest), make(map[string]string)
	answeredSince := func(key string) bool { return b.polledSince(key, c.seq) }
	for _, pr := range c.result.Pulls {
		if key := pullRequestKey(c.forge, pr.Repo, pr.Number); !answeredSince(key) {
			repos[pr.Repo], replaced[key] = struct{}{}, pr
		}
	}
	for _, ref := range c.result.Closed {
		if key := pullRequestKey(c.forge, ref.FullName, ref.Number); !answeredSince(key) {
			repos[ref.FullName], closed[key] = struct{}{}, ref.FullName
		}
	}

	return repos, replaced, closed
}

// polledSince says a poll begun after seq has answered for the pull request.
func (b *board) polledSince(key string, seq uint64) bool { return b.polled[key].seq > seq }

// notePolled records what the poll numbered seq answered for in repo: each
// closed pull request, and each answered one among prs, the repo's rows after
// the poll. An answer for a pull request the board doesn't hold wrote nothing.
func (b *board) notePolled(repo repoKey, seq uint64, prs []PullRequest, replaced map[string]PullRequest, closed map[string]string) {
	note := func(key string) { b.polled[key] = pollAnswer{repo: repo, seq: seq} }
	for _, pr := range prs {
		key := pullRequestKey(pr.Forge, pr.Repo, pr.Number)
		if _, answered := replaced[key]; answered {
			note(key)
		}
	}
	for key, in := range closed {
		if in == repo.repo {
			note(key)
		}
	}
}

// mergeRepoRows replaces forge/fullName's own entries with prs and issues,
// leaving every other repo's untouched. seq and listed are those of
// withoutHeld.
func (b *board) mergeRepoRows(forge Forge, fullName string, seq uint64, branch *MainBranch, prs []PullRequest, issues []Issue, listed func(Forge, string, bool) bool, behind, open map[Forge]uint64, at time.Time) {
	current := b.snap
	merged := Snapshot{Forges: current.Forges, Repos: current.Repos, MainBranches: withMainBranch(current.MainBranches, forge, fullName, branch), GeneratedAt: at.UTC()}
	for _, pr := range current.PullRequests {
		if pr.Forge != forge || pr.Repo != fullName {
			merged.PullRequests = append(merged.PullRequests, pr)
		}
	}
	prs, issues = b.withoutHeld(prs, issues, seq, listed, behind, open, at)
	merged.PullRequests = append(merged.PullRequests, prs...)
	for _, i := range current.Issues {
		if i.Forge != forge || i.Repo != fullName {
			merged.Issues = append(merged.Issues, i)
		}
	}
	merged.Issues = append(merged.Issues, issues...)
	b.stacks = b.stacks.Annotate(merged.PullRequests)
	sortByRecency(merged.PullRequests, merged.Issues)

	b.snap = merged
}

// finishScoped ends the stale marks a scoped refresh made untrue. fetched names
// the repos whose pull requests, issues and default branch were all read.
func (b *board) finishScoped(forge Forge, fetched map[string]bool, at time.Time) {
	b.snap.Repos = withoutStale(b.snap.Repos, forge, fetched)
	if len(fetched) > 0 {
		b.freshest[forge] = at.UTC()
	}
	forges, changed := clearMarkWhenFresh(b.snap.Forges, b.snap.Repos, forge)
	if changed {
		// Every repo on show is current as of now, so the next failed full
		// refresh carries them over as read now, not at the last full read.
		b.lastGood[forge] = at.UTC()
	}
	b.snap.Forges = forges
}

// applyRemoval takes the pull request off the board at once and holds it off.
func (b *board) applyRemoval(c removal, at time.Time) effects {
	key := settledKey(c.forge, c.repo, c.number)
	b.settled[key] = settledRemoval{forge: c.forge, repo: c.repo, issue: c.issue, seq: c.seq, at: at}
	if c.issue {
		b.snap.Issues = slices.DeleteFunc(slices.Clone(b.snap.Issues), func(i Issue) bool {
			return settledKey(i.Forge, i.Repo, i.Number) == key
		})

		return effects{wrote: true}
	}
	if c.merged {
		for _, pr := range b.snap.PullRequests {
			if settledKey(pr.Forge, pr.Repo, pr.Number) == key {
				b.stacks = b.stacks.Remember(pr)
			}
		}
	}
	b.snap.PullRequests = slices.DeleteFunc(slices.Clone(b.snap.PullRequests), func(pr PullRequest) bool {
		return settledKey(pr.Forge, pr.Repo, pr.Number) == key
	})
	// A child of the pull request that just left is no longer stacked.
	b.stacks = b.stacks.Annotate(b.snap.PullRequests)

	return effects{wrote: true}
}

// withoutHeld puts the shown titles and comment times on prs and issues
// (keepShownTitles, keepShownComments) and the shown review decisions and open
// threads on prs, then drops from prs and issues,
// which it edits, every pull request and issue still held off, and forgets the holds whose window has passed or that a read no longer
// lists. seq numbers that read: one begun before the removal may have listed the
// repository before the pull request was there, so it forgets nothing (#5266).
// covered says whether the read behind prs and issues got the forge's own list
// of a repo's pull requests, or of its issues when the last argument is true: rows carried over, or polled one by one, say nothing
// about what the forge lists, so they forget nothing (#5260).
//
// The window bounds what a read begun since the removal is held to (#5294). One
// begun before it was taken before the merge, so the hold still applies to it,
// and is kept past the window while such a read is left behind (#5067).
func (b *board) withoutHeld(prs []PullRequest, issues []Issue, seq uint64, covered func(Forge, string, bool) bool, behind, open map[Forge]uint64, at time.Time) ([]PullRequest, []Issue) {
	b.keepShownTitles(prs, issues, seq, at)
	b.keepQueuePlaces(prs, seq, at)
	b.keepShownLabels(prs, issues, seq, at)
	b.keepShownComments(prs, issues, seq, at)
	b.keepShownVerdicts(prs, seq, at)
	b.keepShownThreads(prs, seq, at)
	if len(b.settled) == 0 {
		return prs, issues
	}

	listed := make(map[string]struct{}, len(prs)+len(issues))
	for _, pr := range prs {
		listed[settledKey(pr.Forge, pr.Repo, pr.Number)] = struct{}{}
	}
	for _, i := range issues {
		listed[settledKey(i.Forge, i.Repo, i.Number)] = struct{}{}
	}

	hidden := make(map[string]bool, len(b.settled))
	oldestOpen := oldestOf(behind, open)
	for key, held := range b.settled {
		_, still := listed[key]
		_, left := behind[held.forge]
		oldest, isOpen := oldestOpen[held.forge]
		expired := at.Sub(held.at) > b.settleWindow
		hidden[key] = !expired || seq <= held.seq
		olderOpen := isOpen && oldest <= held.seq
		// A read left behind blocks the early release at any seq, kept as it was for #5294.
		unlisted := !still && !left && !olderOpen && seq > held.seq && covered(held.forge, held.repo, held.issue)
		if unlisted || expired && !olderOpen {
			delete(b.settled, key)
		}
	}

	return slices.DeleteFunc(prs, func(pr PullRequest) bool {
			return hidden[settledKey(pr.Forge, pr.Repo, pr.Number)]
		}), slices.DeleteFunc(issues, func(i Issue) bool {
			return hidden[settledKey(i.Forge, i.Repo, i.Number)]
		})
}

// listedBy is the covered argument of withoutHeld for what the forges answered:
// a repo is covered when its forge was asked, answered, and neither failed to
// list the repo's pull requests (or issues, for an issue) nor skipped the repo
// as unchanged.
func listedBy(reads map[Forge]forgeRead) func(Forge, string, bool) bool {
	return func(forge Forge, repo string, issue bool) bool {
		r, ok := reads[forge]
		if !ok || !r.asked || r.waiting || !r.result.Health.Reachable {
			return false
		}
		failed := slices.ContainsFunc(r.result.FailedRepos, func(f FailedRepo) bool {
			return f.FullName == repo && (f.PullRequests && !issue || f.Issues && issue)
		})

		return !failed && !slices.Contains(r.result.Unchanged, repo)
	}
}

// oldestOf is, per forge, the older of two numbers: the oldest read left behind
// and the oldest read open, which is what a removal's hold waits for.
func oldestOf(behind, open map[Forge]uint64) map[Forge]uint64 {
	if len(open) == 0 {
		return behind
	}
	oldest := maps.Clone(open)
	for forge, seq := range behind {
		if cur, ok := oldest[forge]; !ok || seq < cur {
			oldest[forge] = seq
		}
	}

	return oldest
}
