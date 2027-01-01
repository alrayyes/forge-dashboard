package dashboard

import (
	"path"
	"slices"
	"strings"
	"time"
)

// A fact is something an event or an action says happened. It enters through
// Aggregator.Report, as plain data that survives serialising, and in no forge's
// words: an adapter translates a payload before it gets here. It is partial: it
// says which rows to fetch again, and apply sets a row's value from it only for
// a kind the record has proven.

// FactKind is what a fact says happened.
type FactKind string

const (
	// FactCheck is a check or status reported for a commit.
	FactCheck FactKind = "check"
	// FactPush is a branch that moved.
	FactPush FactKind = "push"
	// FactPullRequestChanged is a change to a pull request.
	FactPullRequestChanged FactKind = "pullRequestChanged"
	// FactPullRequestMerged is a pull request merged into its base.
	FactPullRequestMerged FactKind = "pullRequestMerged"
	// FactPullRequestClosed is a pull request closed without being merged, which
	// leaves its base where it was. Whoever cannot tell reports a merge.
	FactPullRequestClosed FactKind = "pullRequestClosed"
	// FactPullRequestReopened is a closed pull request opened again.
	FactPullRequestReopened FactKind = "pullRequestReopened"
	// FactReview is a review or a review thread.
	FactReview FactKind = "review"
	// FactComment is a comment on an issue or a pull request.
	FactComment FactKind = "comment"
	// FactIssueChanged is a change to an issue.
	FactIssueChanged FactKind = "issueChanged"
	// FactIssueClosed is an issue closed. It leaves the board and stays off it
	// until a read stops listing it, as a closed pull request does.
	FactIssueClosed FactKind = "issueClosed"
	// FactIssueReopened is a closed issue opened again.
	FactIssueReopened FactKind = "issueReopened"
	// FactRelease is a release.
	FactRelease FactKind = "release"
	// FactReleaseRemoved is a release that was deleted, naming its tag and the
	// time it was published.
	FactReleaseRemoved FactKind = "releaseRemoved"
	// FactAdvisory is an advisory alert.
	FactAdvisory FactKind = "advisory"
	// FactSecretAlert is a secret scanning alert that changed. No row holds
	// one, so it only drops the cached read and tells whoever is watching.
	FactSecretAlert FactKind = "secretAlert"
	// FactVulnerabilityReport is a privately reported vulnerability that was
	// reported or published. Like FactSecretAlert, no row holds one.
	FactVulnerabilityReport FactKind = "vulnerabilityReport"
	// FactCodeScanningAlert is a code scanning alert that changed. Like
	// FactSecretAlert, no row holds one.
	FactCodeScanningAlert FactKind = "codeScanningAlert"
	// FactAccessChange is a deploy key or collaborator added, or a repository
	// made public, or one of those undone. The board holds no row for it: the
	// settings store keeps the list, and the fact tells whoever is watching.
	FactAccessChange FactKind = "accessChange"
	// FactPackage is a package version published. Like FactAccessChange, no row
	// holds it: the settings store keeps the list, and the fact tells whoever is
	// watching.
	FactPackage FactKind = "package"
	// FactDeployment is a deployment that finished: it succeeded, failed or was
	// retired. No row holds it, so it only drops the kept deployments read of
	// its repository, and the repository is read again.
	FactDeployment FactKind = "deployment"
	// FactBranchRule is a change to a branch rule.
	FactBranchRule FactKind = "branchRule"
	// FactRepository is a change to a repository itself.
	FactRepository FactKind = "repository"
	// FactVisibility is a repository stated to be public, private or internal.
	FactVisibility FactKind = "visibility"
	// FactArchived is a repository stated to be archived, which the dashboard
	// stops listing.
	FactArchived FactKind = "archived"
	// FactUnarchived is a repository stated to be no longer archived.
	FactUnarchived FactKind = "unarchived"
	// FactPullRequestLabels is a pull request stated to carry exactly these
	// labels.
	FactPullRequestLabels FactKind = "pullRequestLabels"
	// FactIssueLabels is an issue stated to carry exactly these labels.
	FactIssueLabels FactKind = "issueLabels"
	// FactPullRequestTitle is a pull request stated to be titled so.
	FactPullRequestTitle FactKind = "pullRequestTitle"
	// FactIssueTitle is an issue stated to be titled so.
	FactIssueTitle FactKind = "issueTitle"
)

// Fact names a repository and, as its kind needs, a number, a branch or a
// commit.
type Fact struct {
	Kind  FactKind `json:"kind"`
	Forge Forge    `json:"forge"`
	Repo  string   `json:"repo"`
	// Number is the issue or pull request, or the alert of an advisory fact.
	Number int `json:"number,omitempty"`
	// Branch is the branch pushed to, or the pattern of a branch rule.
	Branch string `json:"branch,omitempty"`
	// Commit is the commit a check reports on, or the one a pushed branch now
	// points at.
	Commit string `json:"commit,omitempty"`
	// Previous is the commit a pushed branch pointed at before. It tells a push
	// that arrives late from the newest one.
	Previous string `json:"previous,omitempty"`
	// Verdict is what a submitted review decided, empty for any other review
	// event and for a review that only commented.
	Verdict ReviewVerdict `json:"verdict,omitempty"`
	// Thread is what a review thread delivery left the thread as, empty for
	// any other review event.
	Thread ThreadState `json:"thread,omitempty"`
	// At is when the review, comment, release, alert or branch rule this fact is
	// about was written, published or updated, in Unix seconds, or 0 when the
	// delivery doesn't say or the event is not the writing of one (an edit, a
	// deletion).
	At int64 `json:"at,omitempty"`
	// Tag is the tag of a release just published as a full one: not a draft, a
	// pre-release, an edit or a deletion.
	Tag string `json:"tag,omitempty"`
	// Severity is how serious an alert just opened is. It is empty for an alert
	// that was closed, and for one whose severity is not one of the four.
	Severity AdvisorySeverity `json:"severity,omitempty"`
	// Rule is the name of the branch rule a fact states something of, kept apart
	// from Branch because an edited rule names no branch there.
	Rule string `json:"rule,omitempty"`
	// UpToDate is whether that rule asks for a branch up to date with its base,
	// empty when the delivery doesn't say or the rule's checks are not enforced.
	UpToDate UpToDateRule `json:"upToDate,omitempty"`
	// Ruleset is the id of the ruleset a branch rule fact is from, 0 for a
	// protection rule.
	Ruleset int64 `json:"ruleset,omitempty"`
	// Visibility is who a visibility fact states can see the repository.
	Visibility Visibility `json:"visibility,omitempty"`
	// Labels is the set of every label a labels fact states its pull request or
	// issue carries, as LabelSet writes it. Empty is a statement too: the set
	// was emptied.
	Labels string `json:"labels,omitempty"`
	// LabelColours is the colour of each of those labels, as LabelColours writes
	// them. Without one for every name the set is compared with reads, never shown.
	LabelColours string `json:"labelColours,omitempty"`
	// URL is where the release a release fact states can be read.
	URL string `json:"url,omitempty"`
	// Title is what a title fact states a pull request or an issue is titled.
	Title string `json:"title,omitempty"`
	// Comment is the comment or review a delivery wrote, edited or deleted, whole.
	// Comparisons with a read never use it: At, Verdict and Thread do that.
	Comment CommentFact `json:"comment,omitzero"`
}

// ReviewVerdict is what a review decided, in no forge's words.
type ReviewVerdict string

const (
	// VerdictApproved is a review that approved the pull request.
	VerdictApproved ReviewVerdict = "approved"
	// VerdictChangesRequested is a review that asked for changes.
	VerdictChangesRequested ReviewVerdict = "changesRequested"
)

// ThreadState is whether a review thread is open, in no forge's words.
type ThreadState string

const (
	// ThreadResolved is a review thread just resolved.
	ThreadResolved ThreadState = "resolved"
	// ThreadUnresolved is a review thread just opened again.
	ThreadUnresolved ThreadState = "unresolved"
)

// ItemKindRow says which kind of row an Item names.
type ItemKindRow string

const (
	// ItemPullRequest is a pull request row.
	ItemPullRequest ItemKindRow = "pullRequest"
	// ItemIssueRow is an issue row.
	ItemIssueRow ItemKindRow = "issue"
	// ItemUnknown is a number nothing says the kind of.
	ItemUnknown ItemKindRow = "unknown"
	// ItemMainBranch is a repository's main branch row.
	ItemMainBranch ItemKindRow = "mainBranch"
	// ItemRepository is a repository.
	ItemRepository ItemKindRow = "repository"
)

// Item is one thing on a fact's forge that needs fetching.
type Item struct {
	Kind   ItemKindRow
	Repo   string
	Number int
}

// proves says whether the record shows f's kind reliable enough to act on: a
// check, a push that names its commit, a review that states a verdict or a
// thread opened again makes the rows it reaches doubtful, a title or a comment changes its row, a
// visibility its repository's row and an archive takes its repository off. Showing a request for changes is
// provesRequest's to say. The caller holds a.mu.
func (a *Aggregator) proves(f Fact) bool {
	switch f.Kind {
	case FactCheck:
		return a.checkFacts.trusted(f.Forge)
	case FactPush:
		return f.Commit != "" && a.comparisons.trusted(f.Forge)
	case FactReview:
		return a.provesReview(f)
	case FactComment:
		return a.provesComment(f)
	case FactPullRequestTitle, FactIssueTitle, FactPullRequestLabels, FactIssueLabels:
		return a.comparisons.proven(f.Forge, f.Kind)
	case FactVisibility, FactArchived:
		return a.comparisons.proven(f.Forge, f.Kind)
	case FactRelease, FactReleaseRemoved, FactAdvisory:
		return f.statesComparable() && a.comparisons.proven(f.Forge, f.Kind)
	case FactBranchRule:
		kind := f.Kind
		if f.Ruleset != 0 {
			kind = factRuleset
		}

		return f.statesComparable() && a.comparisons.proven(f.Forge, kind)
	default:
		return false
	}
}

// provesReview is proves for a review or a thread. Only a thread opened again
// states something of a row, and it is proven by its own record. The caller
// holds a.mu.
func (a *Aggregator) provesReview(f Fact) bool {
	if f.Thread != "" {
		return f.Thread == ThreadUnresolved && a.comparisons.proven(f.Forge, factReviewThread)
	}

	return f.Verdict != "" && a.comparisons.verdictsProven(f.Forge)
}

// provesComment is proves for a comment. An issue's comments are compared apart,
// and by another measure, so a record of pull request comments alone doesn't
// date an issue. The caller holds a.mu.
func (a *Aggregator) provesComment(f Fact) bool {
	if _, issue := a.commentRow(f); issue >= 0 && !a.comparisons.proven(f.Forge, factIssueComment) {
		return false
	}

	return a.comparisons.proven(f.Forge, FactComment)
}

// provesBases says whether the record shows f, a push, reliable enough to make
// the pull requests that target its branch doubtful. The caller holds a.mu.
func (a *Aggregator) provesBases(f Fact) bool {
	return f.Kind == FactPush && f.Commit != "" && a.comparisons.basesProven(f.Forge)
}

// provesRequest says whether the record shows f, a request for changes,
// reliable enough to show. The caller holds a.mu.
func (a *Aggregator) provesRequest(f Fact) bool {
	return f.Kind == FactReview && f.Verdict == VerdictChangesRequested && a.comparisons.requestsProven(f.Forge)
}

// Report takes a fact in and says what needs fetching because of it.
func (a *Aggregator) Report(f Fact) []Item {
	a.mu.Lock()
	next, eff := apply(a.board, factArrived{fact: f, seq: a.currentSeq(), trusted: a.proves(f), baseTrusted: a.provesBases(f), requestTrusted: a.provesRequest(f)}, time.Now())
	a.board = next
	a.retractComparisons(eff.withdrawn)
	a.mu.Unlock()
	a.comparisons.flush()

	over := f.Kind == FactPullRequestMerged || f.Kind == FactPullRequestClosed
	// Before notify, or the watch takes the missing row for one that left
	// without saying how.
	if over {
		a.scheduled.removed(f.Forge, f.Repo, f.Number, f.Kind == FactPullRequestMerged)
	}
	if eff.wrote {
		a.notify(next.snap)
	}
	if over {
		a.forgetAutoUpdateChoice(settledKey(f.Forge, f.Repo, f.Number))
	}

	return eff.fetch
}

// factArrived is a fact reaching the board. seq is the number of the newest
// fetch begun by then, so a later one is told apart.
type factArrived struct {
	fact Fact
	seq  uint64
	// trusted says the record proves facts of this kind and forge reliable
	// enough to show.
	trusted bool
	// baseTrusted is the same for what a push says of the pull requests that
	// have the branch as their base, which has a record of its own.
	baseTrusted bool
	// requestTrusted says the record proves the forge's requests for changes,
	// which trusted, resting on every verdict, does not.
	requestTrusted bool
	// noteOnly says a delivery brought the fact: it is remembered to be compared
	// with the next read, and sets and fetches nothing.
	noteOnly bool
}

// marks says whether c, a fact the record proves reliable, makes the rows it
// reaches doubtful: a check, a review that states a verdict, a thread opened
// again, or a release, advisory or branch rule that states what the record
// compared.
func (c factArrived) marks() bool {
	if !c.trusted {
		return false
	}
	switch c.fact.Kind {
	case FactCheck:
		return true
	case FactRelease, FactReleaseRemoved, FactAdvisory, FactBranchRule:
		return c.fact.statesComparable()
	case FactReview:
		return c.fact.Verdict != "" || c.fact.Thread == ThreadUnresolved
	default:
		return false
	}
}

// statesComparable says whether a release, advisory or rule fact states what a
// read can be set against, which is all the record of its kind vouches for. A
// draft, a closed alert or a wildcard rule states nothing of the kind.
func (f Fact) statesComparable() bool {
	switch f.Kind {
	case FactRelease, FactReleaseRemoved:
		return f.Tag != ""
	case FactAdvisory:
		return f.Severity != ""
	case FactBranchRule:
		return comparableRule(f)
	default:
		return false
	}
}

func (c factArrived) whileBehind(map[Forge]uint64) change { return c }
func (c factArrived) whileOpen(map[Forge]uint64) change   { return c }

func (b *board) applyFact(c factArrived, at time.Time) effects {
	var withdrawn []Comparison
	if !c.noteOnly {
		withdrawn = b.notePush(c, at)
	}
	eff := b.applyKnownFact(c, at)
	eff.withdrawn = withdrawn

	return eff
}

// applyKnownFact is applyFact for a fact whose push, if it is one, is noted.
func (b *board) applyKnownFact(c factArrived, at time.Time) effects {
	f := c.fact
	if c.noteOnly {
		b.noteState(c, at)

		return effects{}
	}
	reached := b.reach(f)
	matched := len(reached) > 0

	b.noteForRead(c, at)

	var eff effects
	eff.wrote = b.showOnRow(c, at)
	if b.releaseShown(f) {
		// The row already has all the delivery says: there is nothing to read.
		return eff
	}
	switch f.Kind {
	case FactArchived:
		if b.takeArchivedOff(c, at) {
			return effects{wrote: true}
		}
	case FactUnarchived:
		b.endArchiveHold(repoKey{f.Forge, f.Repo})
	case FactVisibility:
		eff.wrote = b.noteVisibility(c, at)
	case FactPullRequestMerged, FactPullRequestClosed:
		eff = b.applyRemoval(removal{forge: f.Forge, repo: f.Repo, number: f.Number, merged: f.Kind == FactPullRequestMerged, seq: c.seq}, at)
		reached = withoutGone(f, reached)
	case FactIssueClosed:
		eff = b.applyRemoval(removal{forge: f.Forge, repo: f.Repo, number: f.Number, issue: true, seq: c.seq}, at)
		reached = withoutGone(f, reached)
	case FactPullRequestReopened, FactIssueReopened:
		delete(b.settled, settledKey(f.Forge, f.Repo, f.Number))
	}

	if b.markDoubtful(c, reached, at) {
		eff.wrote = true
	}

	if !matched {
		if f.Kind == FactCheck && f.Commit != "" {
			b.hold(c, at)

			return eff
		}
		reached = []Item{named(f)}
	}
	eff.fetch = reached

	return eff
}

// noteForRead remembers what c states, to compare with the next read.
func (b *board) noteForRead(c factArrived, at time.Time) {
	b.noteConversation(c, at)
	b.noteRelease(c, at)
	b.noteReleaseRemoved(c, at)
	b.noteAdvisory(c, at)
	b.noteRule(c, at)
	b.noteLabels(c, at)
	b.noteTitle(c, at)
	b.noteArchive(c, at)
}

// showOnRow puts on a row what c states about it, and says whether it did.
func (b *board) showOnRow(c factArrived, at time.Time) bool {
	return b.showTitle(c, at) || b.showComment(c, at) || b.showLabels(c, at) || b.showRelease(c, at) || b.showVerdict(c, at) || b.showThread(c, at)
}

// withoutGone drops from reached the row f says has left the board: there is
// nothing of it left to fetch.
func withoutGone(f Fact, reached []Item) []Item {
	var gone Item
	switch f.Kind {
	case FactPullRequestMerged, FactPullRequestClosed:
		gone = Item{ItemPullRequest, f.Repo, f.Number}
	case FactIssueClosed:
		gone = Item{ItemIssueRow, f.Repo, f.Number}
	default:
		return reached
	}

	return slices.DeleteFunc(reached, func(i Item) bool { return i == gone })
}

// toFetch is what Report would name for f, with nothing applied.
func (b *board) toFetch(f Fact) []Item {
	reached := b.reach(f)
	if len(reached) == 0 {
		return []Item{named(f)}
	}

	return withoutGone(f, reached)
}

// named is what f itself names, for when no stored row matches it.
func named(f Fact) Item {
	switch f.Kind {
	case FactPullRequestChanged, FactPullRequestReopened, FactReview:
		return Item{ItemPullRequest, f.Repo, f.Number}
	case FactComment:
		return Item{ItemUnknown, f.Repo, f.Number}
	default:
		return Item{Kind: ItemRepository, Repo: f.Repo}
	}
}

// reach is every stored row f's keys name.
func (b *board) reach(f Fact) []Item {
	r := &reached{board: b, fact: f}
	switch f.Kind {
	case FactCheck:
		r.pullRequests(func(pr PullRequest) bool { return sameCommit(pr.HeadSHA, f.Commit) })
		r.mainBranch(func(m MainBranch) bool { return m.Commit != nil && sameCommit(m.Commit.SHA, f.Commit) })
	case FactPush:
		r.pullRequests(func(pr PullRequest) bool {
			return pr.BaseBranch == f.Branch || pr.HeadBranch == f.Branch && !pr.CrossRepository
		})
		r.mainBranch(func(m MainBranch) bool { return m.Branch == f.Branch })
	case FactPullRequestChanged, FactPullRequestClosed, FactPullRequestReopened:
		r.changed()
	case FactPullRequestMerged:
		r.merged()
	case FactReview:
		r.pullRequests(r.numbered)
	case FactComment:
		r.pullRequests(r.numbered)
		r.issues(func(i Issue) bool { return i.Number == f.Number })
	case FactIssueChanged, FactIssueClosed, FactIssueReopened:
		r.issues(func(i Issue) bool { return i.Number == f.Number })
		if len(r.items) == 0 {
			// Not stored, so it is to be fetched whoever links to it.
			r.add(Item{ItemIssueRow, f.Repo, f.Number})
		}
		r.linking()
	case FactRelease, FactReleaseRemoved, FactAdvisory:
		r.mainBranch(func(MainBranch) bool { return true })
	case FactBranchRule:
		r.pullRequests(func(pr PullRequest) bool { return matchesBranch(f.Branch, pr.BaseBranch) })
	case FactRepository:
		r.everything()
	}

	return r.items
}

// sameCommit matches two commit ids, one of which may be cut to the seven
// characters a stored row keeps.
func sameCommit(a, b string) bool {
	return a != "" && b != "" && (a == b || ShortSHA(a) == b || ShortSHA(b) == a)
}

func matchesBranch(pattern, branch string) bool {
	ok, err := path.Match(pattern, branch)

	return pattern == branch || err == nil && ok
}

// reached collects the rows of one fact, each once.
type reached struct {
	board *board
	fact  Fact
	items []Item
}

func (r *reached) add(i Item) {
	if !slices.Contains(r.items, i) {
		r.items = append(r.items, i)
	}
}

// own reports whether a row of forge and repo is of the fact's repository.
func (r *reached) own(forge Forge, repo string) bool {
	return forge == r.fact.Forge && repo == r.fact.Repo
}

func (r *reached) numbered(pr PullRequest) bool { return pr.Number == r.fact.Number }

func (r *reached) pullRequests(match func(PullRequest) bool) {
	for _, pr := range r.board.snap.PullRequests {
		if r.own(pr.Forge, pr.Repo) && match(pr) {
			r.add(Item{ItemPullRequest, pr.Repo, pr.Number})
		}
	}
}

func (r *reached) issues(match func(Issue) bool) {
	for _, i := range r.board.snap.Issues {
		if r.own(i.Forge, i.Repo) && match(i) {
			r.add(Item{ItemIssueRow, i.Repo, i.Number})
		}
	}
}

func (r *reached) mainBranch(match func(MainBranch) bool) {
	for _, m := range r.board.snap.MainBranches {
		if r.own(m.Forge, m.FullName) && match(m) {
			r.add(Item{Kind: ItemMainBranch, Repo: m.FullName})
		}
	}
}

// stored is the fact's pull request.
func (r *reached) stored() (PullRequest, bool) {
	for _, pr := range r.board.snap.PullRequests {
		if r.own(pr.Forge, pr.Repo) && r.numbered(pr) {
			return pr, true
		}
	}

	return PullRequest{}, false
}

// changed is the pull request, its stack neighbours and the issues it links.
func (r *reached) changed() {
	pr, ok := r.stored()
	if !ok {
		return
	}
	r.pullRequests(r.numbered)
	r.pullRequests(func(other PullRequest) bool {
		return pr.StackedOn != nil && other.Number == pr.StackedOn.Number || slices.Contains(pr.StackChildren, other.Number)
	})
	for _, ref := range slices.Concat(pr.ClosesIssues, pr.MentionsIssues, pr.RefsIssues) {
		r.link(ref)
	}
}

// link adds the stored issue ref names, which may be in another repository.
func (r *reached) link(ref IssueRef) {
	for _, i := range r.board.snap.Issues {
		if i.Forge == r.fact.Forge && i.Repo == ref.Repo && i.Number == ref.Number {
			r.add(Item{ItemIssueRow, i.Repo, i.Number})
		}
	}
}

// merged is changed, and what a merge moves besides: the base, what else is on
// it, and the children now to be retargeted.
func (r *reached) merged() {
	pr, ok := r.stored()
	if !ok {
		return
	}
	r.changed()
	r.pullRequests(func(other PullRequest) bool {
		return other.Number != pr.Number &&
			(other.BaseBranch == pr.BaseBranch || !pr.CrossRepository && other.BaseBranch == pr.HeadBranch)
	})
	r.mainBranch(func(m MainBranch) bool { return m.Branch == pr.BaseBranch })
}

// linking adds every pull request that closes, mentions or references the
// fact's issue, from any repository.
func (r *reached) linking() {
	for _, pr := range r.board.snap.PullRequests {
		if pr.Forge == r.fact.Forge && slices.ContainsFunc(slices.Concat(pr.ClosesIssues, pr.MentionsIssues, pr.RefsIssues), func(ref IssueRef) bool {
			return ref.Repo == r.fact.Repo && ref.Number == r.fact.Number
		}) {
			r.add(Item{ItemPullRequest, pr.Repo, pr.Number})
		}
	}
}

func (r *reached) everything() {
	r.pullRequests(func(PullRequest) bool { return true })
	r.issues(func(Issue) bool { return true })
	r.mainBranch(func(MainBranch) bool { return true })
	for _, repo := range r.board.snap.Repos {
		if r.own(repo.Forge, repo.FullName) {
			r.add(Item{Kind: ItemRepository, Repo: repo.FullName})
		}
	}
}

// heldFactLife is how long a fact that reaches no row is held at most.
const heldFactLife = 24 * time.Hour

// heldFact is a check for a commit no row has yet.
type heldFact struct {
	factArrived
	at time.Time
}

// maxHeldFacts is the most facts held at once. A busy repository whose pull
// requests aren't stored would otherwise grow the list until the next full
// read; past the cap the oldest goes. Dropping one costs only a shortcut: a
// full read names the commit's row itself.
const maxHeldFacts = 512

// hold keeps c, once however often it is delivered, and the newest maxHeldFacts.
// The facts already held are copied only when one is removed, and otherwise
// when append outgrows the array, so an insert costs O(1) amortised. Append
// writes into spare capacity beyond the length another board holds: only one
// successor of a board may be kept, and the aggregator's Report always commits
// the one it makes. Dropped entries stay in the array until append next grows
// it, and that copy takes only the entries still held, so at most a few times
// maxHeldFacts are referenced.
func (b *board) hold(c factArrived, at time.Time) {
	if slices.ContainsFunc(b.held, func(h heldFact) bool { return h.fact == c.fact }) {
		b.held = slices.DeleteFunc(slices.Clone(b.held), func(h heldFact) bool { return h.fact == c.fact })
	}
	b.held = append(b.held, heldFact{c, at})
	if over := len(b.held) - maxHeldFacts; over > 0 {
		b.held = b.held[over:]
	}
}

// dropHeld forgets the held facts drop says to, and those a day old.
func (b *board) dropHeld(at time.Time, drop func(heldFact) bool) {
	gone := func(h heldFact) bool { return at.Sub(h.at) >= heldFactLife || drop(h) }
	if slices.ContainsFunc(b.held, gone) {
		b.held = slices.DeleteFunc(slices.Clone(b.held), gone)
	}
}

// unnamed reports whether a complete read of h's repository that began after h
// arrived has rows that don't name its commit.
func unnamed(h heldFact, seq uint64, prs []PullRequest, branches []MainBranch) bool {
	f := h.fact

	return seq > h.seq &&
		!slices.ContainsFunc(prs, func(pr PullRequest) bool { return pr.Repo == f.Repo && sameCommit(pr.HeadSHA, f.Commit) }) &&
		!slices.ContainsFunc(branches, func(m MainBranch) bool {
			return m.FullName == f.Repo && m.Commit != nil && sameCommit(m.Commit.SHA, f.Commit)
		})
}

// dropHeldAfterFull drops what a full read settles: a repository its forge no
// longer lists takes its held facts with it, and a repository read completely
// answers for the commits it doesn't name.
func (b *board) dropHeldAfterFull(c fullRead, at time.Time) {
	reads := make(map[Forge]forgeRead, len(c.forges))
	for _, r := range c.forges {
		reads[r.forge] = r
	}
	b.dropHeld(at, func(h heldFact) bool {
		r, ok := reads[h.fact.Forge]
		if !ok {
			return true
		}

		return r.droppedBy(h, c.seq)
	})
}

// droppedBy reports whether this read of h's forge, numbered seq, ends h. Only
// a read that began after h arrived can.
func (r forgeRead) droppedBy(h heldFact, seq uint64) bool {
	repo := h.fact.Repo
	if !r.asked || r.waiting || !r.result.Health.Reachable {
		return false
	}
	listed, complete := r.completeFor(repo)
	if !listed {
		return seq > h.seq
	}

	return complete && unnamed(h, seq, r.result.PullRequests, r.result.MainBranches)
}

// PushFact is a push of branch in repo, from the commit before to the commit
// after. A forge writes a branch that did not exist, or no longer does, as a
// commit of nothing but zeros, which is no commit here.
func PushFact(forge Forge, repo, branch, before, after string) Fact {
	return Fact{Kind: FactPush, Forge: forge, Repo: repo, Branch: branch, Commit: realCommit(after), Previous: realCommit(before)}
}

func realCommit(sha string) string {
	if strings.Trim(sha, "0") == "" {
		return ""
	}

	return sha
}
