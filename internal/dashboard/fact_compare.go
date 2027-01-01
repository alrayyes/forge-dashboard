package dashboard

import (
	"log/slog"
	"slices"
	"time"
)

// A push states which commit a branch now points at. That is shown nowhere
// yet: it is remembered, and once a complete read that began after it has been
// made, compared with what that read says, so the difference between the two
// is on record before anything is shown from a push.

// pendingLife is how long a fact waits for a read to compare it with.
const pendingLife = 24 * time.Hour

// maxPendingFacts bounds what is remembered of each class apiece, so a burst
// of one never evicts another. A class is what pendingClass names: pushes,
// releases, removed releases, alerts, rules, visibilities, archives, label sets
// and titles of pull requests and of issues, pull request states, issue states,
// and the conversation facts (comments, reviews and any kind not named
// before). A fact beyond the limit takes the place of the oldest of its class.
const maxPendingFacts = 1000

// pendingClass is the room a fact of kind is kept in.
func pendingClass(kind FactKind) FactKind {
	switch kind {
	case FactPush, FactRelease, FactReleaseRemoved, FactAdvisory, FactBranchRule, FactVisibility, FactArchived,
		FactPullRequestLabels, FactIssueLabels, FactPullRequestTitle, FactIssueTitle:
		return kind
	case FactPullRequestClosed, FactPullRequestMerged, FactPullRequestReopened:
		return FactPullRequestChanged
	case FactIssueClosed, FactIssueReopened:
		return FactIssueChanged
	default:
		return FactComment
	}
}

// pendingFact is a fact waiting for a read to be compared with.
type pendingFact struct {
	fact Fact
	// seq is the number of the newest fetch begun when the push arrived.
	seq uint64
	at  time.Time
	// ambiguous marks a fact whose newest state can't be told: it is forgotten
	// at the next read without being compared.
	ambiguous bool
	// differed is, for a push that was compared, what differed from the read,
	// until newer pushes explain it.
	differed []Comparison
	// later is, for a push whose difference is unexplained, the pushes to its
	// branch delivered since it was compared.
	later []Fact
	// earlier is, for a push, the tips earlier pushes said its branch was at,
	// the newest last.
	earlier []string
}

// Comparison is what a fact said about one row, set against what a later read
// of the repository says.
type Comparison struct {
	// Fact is the fact compared: a push, or any other kind pendingClass keeps.
	Fact Fact
	// Row is the kind of row compared, and Number its pull request, if it is one.
	Row    ItemKindRow
	Number int
	// Field names what was compared, for a comparison that isn't of the fact's own
	// time or state: the ids or the count of a thread's comments.
	Field string
	// Base is set when the commit compared is the pull request's base, not its
	// head.
	Base bool
	// Stated is the commit the push says the branch is at, and Read the one the
	// row has.
	Stated, Read string
	// Differs is set when they are not the same commit.
	Differs bool
	// Behind is set on a push whose read still has the commit the branch was at
	// before it: the read has not caught up, and no other push is in between.
	Behind bool
	// Earlier is the same for a read further back, at a tip an earlier push
	// named.
	Earlier bool
}

// notePush remembers a push that states a tip, once per branch. A delivery out
// of order is told by the commit it follows: an older push is dropped, and any
// other one is taken as the newest. It returns the differences the push
// explains: those a read found at the tip before this push, whose own delivery
// came after that read was compared.
func (b *board) notePush(c factArrived, at time.Time) []Comparison {
	f := c.fact
	if f.Kind != FactPush || f.Commit == "" {
		return nil
	}
	withdrawn := b.withdrawExplained(f, at)
	same := func(p pendingFact) bool {
		return p.fact.Kind == FactPush && p.fact.Forge == f.Forge && p.fact.Repo == f.Repo && p.fact.Branch == f.Branch
	}
	if i := slices.IndexFunc(b.pending, same); i >= 0 && (b.pending[i].fact.followed(f) || b.pending[i].fact == f) {
		return withdrawn
	}
	if b.alreadyCompared(f, at) {
		return withdrawn
	}
	earlier := b.earlierTips(f, at)
	b.keepPending(c, at, same)
	b.pending[len(b.pending)-1].earlier = earlier

	return withdrawn
}

// withdrawExplained takes back the differences of the pushes that f explains. A
// push can land between a delivery and the read that follows it, and its own
// delivery can arrive once that read was compared: the read then holds a tip
// newer than the delivery's, which is no difference. Several can land, and their
// deliveries arrive in any order, so f is kept until the pushes that follow one
// another from the compared one reach every commit the read had. One that
// explains only some of them explains nothing, since the rest are still
// unexplained. A push is withdrawn once.
func (b *board) withdrawExplained(f Fact, at time.Time) []Comparison {
	var withdrawn []Comparison
	cloned := false
	for i, o := range b.compared {
		if len(o.differed) == 0 || at.Sub(o.at) >= pendingLife || !o.fact.sameBranch(f) || slices.Contains(o.later, f) {
			continue
		}
		if !cloned {
			b.compared, cloned = slices.Clone(b.compared), true
		}
		o.later = slices.Concat(o.later[max(len(o.later)-maxLaterPushes+1, 0):], []Fact{f})
		if o.explained() {
			withdrawn = append(withdrawn, o.differed...)
			o.differed, o.later = nil, nil
		}
		b.compared[i] = o
	}

	return withdrawn
}

// maxLaterPushes bounds the pushes kept to explain one difference, and the tips
// remembered of a branch.
const maxLaterPushes = 20

// explained says whether the pushes that followed p, one after another, reach
// every commit a read differed at.
func (p pendingFact) explained() bool {
	reached := []string{p.fact.Commit}
	for i := 0; i < len(reached); i++ {
		for _, f := range p.later {
			if sameCommit(f.Previous, reached[i]) && !hasCommit(reached, f.Commit) {
				reached = append(reached, f.Commit)
			}
		}
	}

	return !slices.ContainsFunc(p.differed, func(c Comparison) bool { return !hasCommit(reached, c.Read) })
}

func hasCommit(commits []string, sha string) bool {
	return slices.ContainsFunc(commits, func(other string) bool { return sameCommit(other, sha) })
}

func (f Fact) sameBranch(o Fact) bool {
	return f.Forge == o.Forge && f.Repo == o.Repo && f.Branch == o.Branch
}

// earlierTips is where the pushes known so far say f's branch was before f: what
// the push waiting for a read, or else the one compared last, knew and named.
func (b *board) earlierTips(f Fact, at time.Time) []string {
	last, found := pendingFact{}, false
	for _, o := range slices.Concat(b.compared, b.pending) {
		if o.fact.Kind == FactPush && at.Sub(o.at) < pendingLife && o.fact.sameBranch(f) {
			last, found = o, true
		}
	}
	if !found {
		return nil
	}
	tips := slices.Concat(last.earlier, []string{last.fact.Previous, last.fact.Commit})

	return tips[max(len(tips)-maxLaterPushes, 0):]
}

// keepPending remembers c in place of what same matches, and bounds the list
// by class, dropping the oldest of c's own class beyond the limit.
func (b *board) keepPending(c factArrived, at time.Time, same func(pendingFact) bool) {
	f := c.fact
	ofClass := func(p pendingFact) bool { return pendingClass(p.fact.Kind) == pendingClass(f.Kind) }
	kept := 0
	for _, p := range b.pending {
		if !same(p) && ofClass(p) {
			kept++
		}
	}
	// Dropping the oldest of the class takes room for the new fact.
	drop := max(kept-maxPendingFacts+1, 0)
	next := make([]pendingFact, 0, len(b.pending)+1)
	for _, p := range b.pending {
		if same(p) {
			continue
		}
		if drop > 0 && ofClass(p) {
			drop--

			continue
		}
		next = append(next, p)
	}
	next = append(next, pendingFact{fact: f, seq: c.seq, at: at})
	b.pending = next
}

// compareFactsWith compares the pending facts of the repository c read (every
// kind pendingClass keeps: pushes, releases, alerts, rules, titles, states,
// comments and reviews, but not visibilities) with what c says of it. A scoped
// read answers for a push, a release, a pull request and the rest only when it
// read the repository's pull requests and its main branch, and for an issue's
// state only while open still has its issues part: a newer full read that shut
// it leaves the board's rows, not c's listing. That full read need not have
// compared the issue: it may have skipped the repository as unchanged or failed
// its issues, so the rows can still be the old ones.
func (b *board) compareFactsWith(c repoRead, open openParts, at time.Time) []Comparison {
	return b.compareFacts(at, func(p pendingFact) (factAnswer, bool) {
		// A scoped read lists no repository row, so it can't answer for a
		// visibility or an archive.
		if p.fact.Kind == FactVisibility || p.fact.Kind == FactArchived || p.fact.Forge != c.forge || p.fact.Repo != c.fullName || c.seq <= p.seq {
			return factAnswer{}, false
		}
		answer := factAnswer{listed: true, complete: open.pulls && c.branchOK, prs: c.pullRequests, issuesComplete: open.issues, issues: c.issues}
		if c.branch != nil {
			answer.mains = []MainBranch{*c.branch}
		}

		return answer, true
	})
}

// factAnswer is what a read says of one pending fact's repository.
type factAnswer struct {
	// listed is false when the read no longer lists the repository.
	listed bool
	// complete says the rows below are all of the repository's.
	complete bool
	prs      []PullRequest
	mains    []MainBranch
	// issuesComplete says issues are all of the repository's open ones, whether
	// or not the pull requests and the branch were read.
	issuesComplete bool
	issues         []Issue
	repos          []Repo
}

// completeFor says whether the read read all that f is compared with.
func (a factAnswer) completeFor(f Fact) bool {
	// The listing alone answers for an archive.
	if f.Kind == FactArchived {
		return true
	}
	if f.statesIssue() || f.Kind == FactIssueLabels || f.Kind == FactIssueTitle {
		return a.issuesComplete
	}
	// A comment is on an issue or on a pull request, and nothing says which until
	// the read is set against both.
	if f.Kind == FactComment {
		return a.complete && a.issuesComplete
	}

	return a.complete
}

// compareFacts compares each pending fact, of whatever kind, with what answer
// says of its repository, and forgets the fact once it is compared, or its
// repository is gone, or it is old. answer's second result is false for a fact
// the read can't answer for.
func (b *board) compareFacts(at time.Time, answer func(pendingFact) (factAnswer, bool)) []Comparison {
	var out []Comparison
	b.pending = slices.DeleteFunc(slices.Clone(b.pending), func(p pendingFact) bool {
		if at.Sub(p.at) >= pendingLife {
			return true
		}
		a, ok := answer(p)
		if !ok {
			return false
		}
		// An archive is the one fact a repository's absence answers.
		if !a.listed && p.fact.Kind != FactArchived {
			return true
		}
		if !a.completeFor(p.fact) {
			return false
		}
		compared := p.compare(a)
		out = append(out, compared...)
		b.rememberComparedFact(p, compared, at)

		return true
	})

	return out
}

// rememberComparedFact keeps p in the record of its kind once a read has
// answered it. A visibility, release or removal pair that couldn't be put in
// order is kept too, so neither side is compared alone afterwards.
func (b *board) rememberComparedFact(p pendingFact, results []Comparison, at time.Time) {
	compared := len(results) > 0
	passed := compared || p.ambiguous

	if passed && b.rememberPassed(p, at) {
		return
	}
	switch {
	case p.fact.Kind == FactPush:
		p.differed = slices.DeleteFunc(slices.Clone(results), func(c Comparison) bool { return !c.Differs })
		b.rememberCompared(p, at)
	case p.fact.Kind == FactAdvisory && compared:
		b.rememberComparedAlert(p, at)
	case p.fact.Kind == FactBranchRule && compared:
		b.rememberComparedRule(p, at)
	case p.commentedIssue(results):
		b.rememberComparedComment(p, at)
	case p.fact.statesSubject():
		b.rememberComparedState(p, at)
	}
}

// rememberPassed keeps p in the record of its kind, for the kinds that are
// remembered once a read has compared them or passed an unorderable pair of
// them. It says whether p was one of those.
func (b *board) rememberPassed(p pendingFact, at time.Time) bool {
	switch {
	case p.fact.Kind == FactRelease:
		b.rememberComparedRelease(p, at)
	case p.fact.Kind == FactReleaseRemoved:
		b.rememberComparedRemoval(p, at)
	case p.fact.Kind == FactVisibility:
		b.rememberComparedVisibility(p, at)
	case p.fact.statesLabels():
		b.rememberComparedLabels(p, at)
	case p.fact.statesTitle():
		b.rememberComparedTitle(p, at)
	default:
		return false
	}

	return true
}

// compare sets p against what a read says of the rows it is about.
func (p pendingFact) compare(a factAnswer) []Comparison {
	prs, mains, repos := a.prs, a.mains, a.repos
	switch p.fact.Kind {
	case FactPush:
		return p.comparePush(prs, mains)
	case FactRelease:
		return p.compareRelease(mains)
	case FactReleaseRemoved:
		return p.compareRemoval(mains)
	case FactAdvisory:
		return p.compareAdvisory(mains)
	case FactBranchRule:
		return p.compareRule(prs)
	case FactVisibility:
		return p.compareVisibility(repos)
	case FactArchived:
		return p.compareArchive(a.listed)
	case FactPullRequestLabels, FactIssueLabels:
		return p.compareLabels(prs, a.issues)
	case FactPullRequestTitle, FactIssueTitle:
		return p.compareTitle(prs, a.issues)
	case FactPullRequestClosed, FactPullRequestMerged, FactPullRequestReopened:
		return p.compareState(prs)
	case FactIssueClosed, FactIssueReopened:
		return p.compareIssueState(a.issues)
	case FactComment:
		if out := p.compareConversation(prs); out != nil {
			return out
		}

		return p.compareIssueComment(prs, a.issues)
	default:
		return p.compareConversation(prs)
	}
}

// comparePush sets the push against the heads, the bases and the default branch
// a read has at the pushed branch. A fork's head branch is another repository's,
// but its base is in this one.
func (p pendingFact) comparePush(prs []PullRequest, mains []MainBranch) []Comparison {
	f := p.fact
	var out []Comparison
	for _, pr := range prs {
		if pr.Forge != f.Forge || pr.Repo != f.Repo {
			continue
		}
		if pr.HeadBranch == f.Branch && !pr.CrossRepository && pr.HeadSHA != "" {
			out = append(out, p.compared(ItemPullRequest, pr.Number, pr.HeadSHA))
		}
		if pr.BaseBranch == f.Branch && pr.BaseSHA != "" {
			c := p.compared(ItemPullRequest, pr.Number, pr.BaseSHA)
			c.Base = true
			out = append(out, c)
		}
	}
	for _, m := range mains {
		if m.Forge == f.Forge && m.FullName == f.Repo && m.Branch == f.Branch {
			out = append(out, p.compareMain(m)...)
		}
	}

	return out
}

// compareMain sets the push against the default branch's row: its Tip, or the
// commit it shows when the source didn't say the tip. A row that may trail its
// branch disproves a push only when the pushed commit has a run there, and not
// by showing the commit the branch was at before, which a force push back to a
// commit that ran earlier does until its new run exists. Nothing is compared
// when neither can answer.
func (p pendingFact) compareMain(m MainBranch) []Comparison {
	if m.Tip != "" {
		return []Comparison{p.compared(ItemMainBranch, 0, m.Tip)}
	}
	if m.Commit == nil {
		return nil
	}
	c := p.compared(ItemMainBranch, 0, m.Commit.SHA)
	ran := func(sha string) bool { return sameCommit(p.fact.Commit, sha) }
	if c.Differs && m.CommitMayTrail && (c.Behind || !slices.ContainsFunc(m.RunCommits, ran)) {
		return nil
	}

	return []Comparison{c}
}

func (p pendingFact) compared(row ItemKindRow, number int, read string) Comparison {
	differs := !sameCommit(p.fact.Commit, read)
	behind := differs && p.fact.Kind == FactPush && sameCommit(p.fact.Previous, read)

	return Comparison{
		Fact: p.fact, Row: row, Number: number, Stated: p.fact.Commit, Read: read, Differs: differs,
		Behind: behind, Earlier: differs && !behind && hasCommit(p.earlier, read),
	}
}

// answerOf is what r, one forge's part of a read numbered seq, says of the
// repository of p. A read that began before p arrived, or that asked for
// nothing or failed, can't answer for it.
func (r forgeRead) answerOf(p pendingFact, seq uint64) (factAnswer, bool) {
	if p.fact.Forge != r.forge || seq <= p.seq || !r.asked || r.waiting || !r.result.Health.Reachable {
		return factAnswer{}, false
	}
	listed, complete := r.completeFor(p.fact.Repo)
	// A listing missing an installation can't say a repository is gone.
	if p.fact.Kind == FactArchived && !listed && len(r.result.Health.FailedInstallations) > 0 {
		return factAnswer{}, false
	}

	return factAnswer{
		listed: listed, complete: complete, prs: r.result.PullRequests, mains: r.result.MainBranches,
		repos: r.result.Repos, issuesComplete: r.issuesCompleteFor(p.fact.Repo), issues: r.result.Issues,
	}, true
}

// issuesCompleteFor says whether r read all of repo's issues: it did not skip it
// as unchanged, and its issues did not fail.
func (r forgeRead) issuesCompleteFor(repo string) bool {
	return !slices.Contains(r.result.Unchanged, repo) &&
		!slices.ContainsFunc(r.result.FailedRepos, func(f FailedRepo) bool { return f.FullName == repo && f.Issues })
}

// completeFor says whether r lists repo, and whether it read all of it: not
// skipped as unchanged, and with neither its pull requests nor its main branch
// failing.
func (r forgeRead) completeFor(repo string) (listed, complete bool) {
	if !slices.ContainsFunc(r.result.Repos, func(other Repo) bool { return other.FullName == repo }) {
		return false, false
	}

	return true, !slices.Contains(r.result.Unchanged, repo) &&
		!slices.ContainsFunc(r.result.FailedRepos, func(f FailedRepo) bool {
			return f.FullName == repo && (f.PullRequests || f.MainBranch)
		})
}

// comparedOnly says whether a delivery's fact of kind is always reported, to be
// set against later reads, whether or not it is trusted. Most such kinds are
// shown nowhere; a proven title, comment or privatization also changes its row. A kind
// joins once its deliveries are translated.
func comparedOnly(kind FactKind) bool {
	return kind == FactPush || kind == FactReview || kind == FactComment || kind == FactRelease || kind == FactReleaseRemoved || kind == FactAdvisory || kind == FactBranchRule || kind == FactVisibility || kind == FactArchived || kind == FactUnarchived ||
		kind == FactPullRequestLabels || kind == FactIssueLabels || kind == FactPullRequestTitle || kind == FactIssueTitle
}

// FactComparisonCount is how often a later read agreed with a fact of one kind,
// and how often it differed.
type FactComparisonCount struct {
	Agreed   int `json:"agreed"`
	Differed int `json:"differed"`
}

// factPushHead counts, apart from FactPush, only the pushes compared with a pull
// request's head, which is the only comparison that backs marking a pull request.
// Pushes to the default branch compare with the main branch row and say nothing
// of a head, so they don't count towards it.
const factPushHead FactKind = "pushHead"

// factPushBase counts only the pushes compared with a pull request's base
// commit, which is the only comparison that backs marking the pull requests
// that target a branch.
const factPushBase FactKind = "pushBase"

// recordComparisons counts what reads said of facts. Each difference is logged
// with what each side said, so it can be looked into. The caller flushes
// a.comparisons after releasing mu.
func (a *Aggregator) recordComparisons(compared []Comparison) {
	if len(compared) == 0 {
		return
	}
	for kind, base := range map[FactKind]bool{factPushHead: false, factPushBase: true} {
		for _, c := range pushOutcomes(compared, base) {
			a.comparisons.add(a.credentialFor(c.Fact.Forge), comparisonKey{c.Fact.Forge, kind}, "", c.Differs)
		}
	}
	for _, c := range compared {
		for i, key := range comparisonKeys(c) {
			// Only the first is a kind of its own; the rest are the subsets
			// trust rests on, which keep no fields.
			field := ""
			if i == 0 {
				field = comparedField(c)
			}
			a.comparisons.add(a.credentialFor(c.Fact.Forge), key, field, c.Differs)
		}
		if c.Differs {
			attrs := []any{
				"forge", c.Fact.Forge, "kind", c.Fact.Kind, "repo", c.Fact.Repo,
				"branch", c.Fact.Branch, "row", c.Row, "number", c.Number, "base", c.Base, "stated", c.Stated, "read", c.Read,
				"behind", c.Behind, "earlier", c.Earlier,
			}
			if c.Field != "" {
				attrs = append(attrs, "field", c.Field)
			}
			slog.Warn("a read differs from the fact before it", attrs...)
		}
	}
}

// retractComparisons takes back differences recordComparisons counted, which a
// newer push has since explained. Each is counted nowhere afterwards: it was
// neither an agreement nor a difference. The caller flushes a.comparisons after
// releasing mu.
func (a *Aggregator) retractComparisons(withdrawn []Comparison) {
	if len(withdrawn) == 0 {
		return
	}
	for kind, base := range map[FactKind]bool{factPushHead: false, factPushBase: true} {
		for _, c := range pushOutcomes(withdrawn, base) {
			a.comparisons.retract(a.credentialFor(c.Fact.Forge), comparisonKey{c.Fact.Forge, kind}, "", c.Differs)
		}
	}
	for _, c := range withdrawn {
		for i, key := range comparisonKeys(c) {
			field := ""
			if i == 0 {
				field = comparedField(c)
			}
			a.comparisons.retract(a.credentialFor(c.Fact.Forge), key, field, c.Differs)
		}
		slog.Info("a difference is withdrawn, a newer push explains it",
			"forge", c.Fact.Forge, "repo", c.Fact.Repo, "branch", c.Fact.Branch, "stated", c.Stated, "read", c.Read)
	}
}

// factReviewVerdict counts, apart from FactReview, only the reviews compared by
// their verdict, which is the only comparison that backs marking a pull
// request. The time of a review says nothing of a verdict.
const factReviewVerdict FactKind = "reviewVerdict"

// factRequestedChanges counts, among those, the requests for changes, which is
// what backs showing one. Approvals are compared by another field and say
// nothing of it.
const factRequestedChanges FactKind = "reviewChangesRequested"

// factReviewThread counts the review threads compared with a pull request's
// open ones, apart from FactReview.
const factReviewThread FactKind = "reviewThread"

// factRuleset counts the statements of rulesets apart from those of protection
// rules (FactBranchRule): they are read from another part of the delivery.
const factRuleset FactKind = "ruleset"

// pushOutcomes reduces the comparisons of pushes with pull request heads, or
// with their base commits, to one per push: a push that reaches many pull
// requests is one piece of evidence, and it differed if any of them did.
func pushOutcomes(compared []Comparison, base bool) []Comparison {
	var out []Comparison
	at := map[Fact]int{}
	for _, c := range compared {
		if c.Fact.Kind != FactPush || c.Row != ItemPullRequest || c.Base != base {
			continue
		}
		i, seen := at[c.Fact]
		if !seen {
			at[c.Fact] = len(out)
			out = append(out, c)

			continue
		}
		out[i].Differs = out[i].Differs || c.Differs
	}

	return out
}

// comparisonKeys is every count c belongs to.
func comparisonKeys(c Comparison) []comparisonKey {
	if c.Field != "" {
		return []comparisonKey{{c.Fact.Forge, factCommentList}}
	}
	if c.Fact.Kind == FactComment && c.Row == ItemIssueRow {
		return []comparisonKey{{c.Fact.Forge, factIssueComment}}
	}
	if c.Fact.Thread != "" {
		return []comparisonKey{{c.Fact.Forge, factReviewThread}}
	}
	if c.Fact.Ruleset != 0 {
		return []comparisonKey{{c.Fact.Forge, factRuleset}}
	}
	keys := []comparisonKey{{c.Fact.Forge, c.Fact.Kind}}
	if c.Fact.byVerdict() {
		keys = append(keys, comparisonKey{c.Fact.Forge, factReviewVerdict})
		if c.Fact.Verdict == VerdictChangesRequested {
			keys = append(keys, comparisonKey{c.Fact.Forge, factRequestedChanges})
		}
	}

	return keys
}

// FactComparisons is how reads compared with the facts of kind that forge sent,
// over the life of its connection.
func (a *Aggregator) FactComparisons(forge Forge, kind FactKind) FactComparisonCount {
	return a.comparisons.count(forge, kind)
}

// trusted says whether the record so far proves forge's pushes reliable enough
// to mark a pull request by its head.
func (l *comparisonLog) trusted(forge Forge) bool {
	return l.proven(forge, factPushHead)
}

// basesProven says the same of what forge's pushes say of base branches.
func (l *comparisonLog) basesProven(forge Forge) bool {
	return l.proven(forge, factPushBase)
}

// verdictsProven says whether the record so far shows forge's review verdicts
// reliable enough to mark a pull request.
func (l *comparisonLog) verdictsProven(forge Forge) bool {
	return l.proven(forge, factReviewVerdict)
}

// requestsProven says the same of its requests for changes alone, reliable
// enough to show one.
func (l *comparisonLog) requestsProven(forge Forge) bool {
	return l.proven(forge, factRequestedChanges)
}

// proven is the rule all trust rests on: trustedAgreements comparisons of kind
// agreed and none differed on this connection.
func (l *comparisonLog) proven(forge Forge, kind FactKind) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	n := l.counts[comparisonKey{forge, kind}]

	return !l.unread[forge] && n.Agreed >= trustedAgreements && n.Differed == 0
}
