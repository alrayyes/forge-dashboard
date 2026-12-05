package dashboard

import (
	"log/slog"
	"slices"
	"sync"
	"time"
)

// A push states which commit a branch now points at. That is shown nowhere
// yet: it is remembered, and once a complete read that began after it has been
// made, compared with what that read says, so the difference between the two
// is on record before anything is shown from a push.

// pushLife is how long a push waits for a read to compare it with.
const pushLife = 24 * time.Hour

// maxPendingPushes bounds what is remembered. A push beyond it takes the place
// of the oldest.
const maxPendingPushes = 1000

// pendingPush is a push waiting for a read to be compared with.
type pendingPush struct {
	fact Fact
	// seq is the number of the newest fetch begun when the push arrived.
	seq uint64
	at  time.Time
}

// Comparison is what a push said about one row, set against what a later read
// of the repository says.
type Comparison struct {
	// Fact is the push.
	Fact Fact
	// Row is the kind of row compared, and Number its pull request, if it is one.
	Row    ItemKindRow
	Number int
	// Stated is the commit the push says the branch is at, and Read the one the
	// row has.
	Stated, Read string
	// Differs is set when they are not the same commit.
	Differs bool
}

// notePush remembers a push that states a tip, once per branch. A delivery out
// of order is told by the commit it follows: an older push is dropped, and any
// other one is taken as the newest.
func (b *board) notePush(c factArrived, at time.Time) {
	f := c.fact
	if f.Kind != FactPush || f.Commit == "" {
		return
	}
	same := func(p pendingPush) bool {
		return p.fact.Forge == f.Forge && p.fact.Repo == f.Repo && p.fact.Branch == f.Branch
	}
	if i := slices.IndexFunc(b.pushes, same); i >= 0 && (sameCommit(b.pushes[i].fact.Previous, f.Commit) || b.pushes[i].fact == f) {
		return
	}
	if b.alreadyCompared(f, at) {
		return
	}
	pushes := slices.DeleteFunc(slices.Clone(b.pushes), same)
	if len(pushes) >= maxPendingPushes {
		pushes = pushes[len(pushes)-maxPendingPushes+1:]
	}
	b.pushes = slices.Concat(pushes, []pendingPush{{fact: f, seq: c.seq, at: at}})
}

// comparePushesWith compares the pushes to the repository c read with what c
// says of it. A scoped read answers only when it read the repository's pull
// requests and its main branch.
func (b *board) comparePushesWith(c repoRead, pulls bool, at time.Time) []Comparison {
	return b.comparePushes(at, func(p pendingPush) (pushAnswer, bool) {
		if p.fact.Forge != c.forge || p.fact.Repo != c.fullName || c.seq <= p.seq || !pulls || !c.branchOK {
			return pushAnswer{}, false
		}
		answer := pushAnswer{listed: true, complete: true, prs: c.pullRequests}
		if c.branch != nil {
			answer.mains = []MainBranch{*c.branch}
		}

		return answer, true
	})
}

// pushAnswer is what a read says of one pending push's repository.
type pushAnswer struct {
	// listed is false when the read no longer lists the repository.
	listed bool
	// complete says the rows below are all of the repository's.
	complete bool
	prs      []PullRequest
	mains    []MainBranch
}

// comparePushes compares each pending push with what answer says of its
// repository, and forgets the push once it is compared, or its repository is
// gone, or it is old. answer's second result is false for a push the read
// can't answer for.
func (b *board) comparePushes(at time.Time, answer func(pendingPush) (pushAnswer, bool)) []Comparison {
	var out []Comparison
	b.pushes = slices.DeleteFunc(slices.Clone(b.pushes), func(p pendingPush) bool {
		if at.Sub(p.at) >= pushLife {
			return true
		}
		a, ok := answer(p)
		if !ok {
			return false
		}
		if !a.listed {
			return true
		}
		if !a.complete {
			return false
		}
		out = append(out, p.compare(a.prs, a.mains)...)
		b.rememberCompared(p)

		return true
	})

	return out
}

// compare sets the push against the rows a read has of its branch. A pull
// request's base says nothing of the commit, and a fork's head branch is
// another repository's, so neither is compared.
func (p pendingPush) compare(prs []PullRequest, mains []MainBranch) []Comparison {
	f := p.fact
	var out []Comparison
	for _, pr := range prs {
		if pr.Forge == f.Forge && pr.Repo == f.Repo && pr.HeadBranch == f.Branch && !pr.CrossRepository && pr.HeadSHA != "" {
			out = append(out, p.compared(ItemPullRequest, pr.Number, pr.HeadSHA))
		}
	}
	for _, m := range mains {
		if m.Forge == f.Forge && m.FullName == f.Repo && m.Branch == f.Branch && m.Commit != nil {
			out = append(out, p.compared(ItemMainBranch, 0, m.Commit.SHA))
		}
	}

	return out
}

func (p pendingPush) compared(row ItemKindRow, number int, read string) Comparison {
	return Comparison{Fact: p.fact, Row: row, Number: number, Stated: p.fact.Commit, Read: read, Differs: !sameCommit(p.fact.Commit, read)}
}

// answerOf is what r, one forge's part of a read numbered seq, says of the
// repository of p. A read that began before p arrived, or that asked for
// nothing or failed, can't answer for it.
func (r forgeRead) answerOf(p pendingPush, seq uint64) (pushAnswer, bool) {
	if p.fact.Forge != r.forge || seq <= p.seq || !r.asked || r.waiting || !r.result.Health.Reachable {
		return pushAnswer{}, false
	}
	listed, complete := r.completeFor(p.fact.Repo)

	return pushAnswer{listed: listed, complete: complete, prs: r.result.PullRequests, mains: r.result.MainBranches}, true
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

// comparedOnly says whether facts of kind are set against later reads and
// shown nowhere. A kind joins once its deliveries are translated; it leaves
// when the record says it can be trusted to show a row.
func comparedOnly(kind FactKind) bool { return kind == FactPush }

// FactComparisonCount is how often a later read agreed with a fact of one kind,
// and how often it differed.
type FactComparisonCount struct {
	Agreed, Differed int
}

type comparisonKey struct {
	forge Forge
	kind  FactKind
}

// comparisonLog counts comparisons per forge and kind of fact.
type comparisonLog struct {
	mu     sync.Mutex
	counts map[comparisonKey]FactComparisonCount
}

// recordComparisons counts what reads said of facts. Each difference is logged
// with what each side said, so it can be looked into.
func (a *Aggregator) recordComparisons(compared []Comparison) {
	if len(compared) == 0 {
		return
	}
	a.comparisons.mu.Lock()
	defer a.comparisons.mu.Unlock()
	if a.comparisons.counts == nil {
		a.comparisons.counts = map[comparisonKey]FactComparisonCount{}
	}
	for _, c := range compared {
		key := comparisonKey{c.Fact.Forge, c.Fact.Kind}
		n := a.comparisons.counts[key]
		if c.Differs {
			n.Differed++
			slog.Warn("a read differs from the fact before it", "forge", c.Fact.Forge, "kind", c.Fact.Kind, "repo", c.Fact.Repo,
				"branch", c.Fact.Branch, "row", c.Row, "number", c.Number, "stated", c.Stated, "read", c.Read)
		} else {
			n.Agreed++
		}
		a.comparisons.counts[key] = n
	}
}

// FactComparisons is how reads compared with the facts of kind that forge sent,
// since the process started.
func (a *Aggregator) FactComparisons(forge Forge, kind FactKind) FactComparisonCount {
	a.comparisons.mu.Lock()
	defer a.comparisons.mu.Unlock()

	return a.comparisons.counts[comparisonKey{forge, kind}]
}
