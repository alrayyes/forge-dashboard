package dashboard

import (
	"slices"
	"time"
)

// A check fact the record proves reliable makes the pull requests and main
// branches of its commit doubtful and has them fetched. It does not set what a
// row shows: a row holds counts of checks, not the checks, so a fact can't say
// what the counts are now.

// recheckLife is how long a pull request or main branch says it is being
// rechecked at most, if no read comes to replace it.
const recheckLife = 5 * time.Minute

// mainBranchNumber stands in for a pull request number where a recheck is of a
// repository's main branch: no pull request is numbered 0.
const mainBranchNumber = 0

// recheck is a pull request or main branch made doubtful at the time at, by the
// latest fact that arrived after the fetch numbered seq began. A further fact
// renews seq and not at, so recheckLife is counted from the first.
type recheck struct {
	forge  Forge
	repo   string
	number int
	seq    uint64
	at     time.Time
}

// markRechecking notes each pull request and main branch among reached as
// doubtful, and says whether any was newly so.
func (b *board) markRechecking(c factArrived, reached []Item, at time.Time) bool {
	var marked bool
	for _, item := range reached {
		if item.Kind != ItemPullRequest && item.Kind != ItemMainBranch {
			continue
		}
		key := pullRequestKey(c.fact.Forge, item.Repo, item.Number)
		r, already := b.rechecking[key]
		if !already {
			marked = true
			r = recheck{c.fact.Forge, item.Repo, item.Number, c.seq, at}
		}
		r.seq = max(r.seq, c.seq)
		b.rechecking[key] = r
	}

	return marked
}

// markDoubtful marks the pull requests c is proven to have made stale, among
// reached, the rows its fact names, or by the branch it pushed to.
func (b *board) markDoubtful(c factArrived, reached []Item, at time.Time) bool {
	var stale []Item
	if c.marks() {
		stale = reached
	}
	if c.trusted && c.fact.Kind == FactPush {
		stale = b.headsOf(c.fact)
	}
	if c.baseTrusted {
		stale = append(stale, b.basedOn(c.fact)...)
	}

	return b.markRechecking(c, stale, at)
}

// settleRechecking ends the doubt a read begun after the fact has answered, or
// that is recheckLife old, or whose row is gone, and sets each row's flag to
// match.
func (b *board) settleRechecking(at time.Time) {
	for key, r := range b.rechecking {
		if at.Sub(r.at) >= recheckLife || b.rereadSince(key, r) {
			delete(b.rechecking, key)
		}
	}
	rows := map[string]bool{}
	prsChanged, branchesChanged := false, false
	for _, pr := range b.snap.PullRequests {
		key := pullRequestKey(pr.Forge, pr.Repo, pr.Number)
		_, doubtful := b.rechecking[key]
		rows[key] = true
		prsChanged = prsChanged || pr.Rechecking != doubtful
	}
	for _, m := range b.snap.MainBranches {
		key := pullRequestKey(m.Forge, m.FullName, mainBranchNumber)
		_, doubtful := b.rechecking[key]
		rows[key] = true
		branchesChanged = branchesChanged || m.Rechecking != doubtful
	}
	for key := range b.rechecking {
		if !rows[key] {
			delete(b.rechecking, key)
		}
	}
	if prsChanged {
		b.flagPullRequests()
	}
	if branchesChanged {
		b.flagMainBranches()
	}
}

// flagPullRequests replaces the pull request rows with ones whose flags match.
func (b *board) flagPullRequests() {
	next := slices.Clone(b.snap.PullRequests)
	for i := range next {
		_, next[i].Rechecking = b.rechecking[pullRequestKey(next[i].Forge, next[i].Repo, next[i].Number)]
	}
	// A stack's counts are only as reliable as every member's, so they follow.
	b.stacks = b.stacks.Annotate(next)
	b.snap.PullRequests = next
}

// flagMainBranches is flagPullRequests for the main branch rows.
func (b *board) flagMainBranches() {
	next := slices.Clone(b.snap.MainBranches)
	for i := range next {
		_, next[i].Rechecking = b.rechecking[pullRequestKey(next[i].Forge, next[i].FullName, mainBranchNumber)]
	}
	b.snap.MainBranches = next
}

// rereadSince says whether a read begun after r's fact has written the row. For
// a pull request that is a poll that answered for it, a scoped read of its
// repository, or a full read of its forge that read the repository. For a main
// branch it is a read of the row, or a full read that got it.
func (b *board) rereadSince(key string, r recheck) bool {
	repo := repoKey{r.forge, r.repo}
	full := b.fullSeq[r.forge] > r.seq && !b.skipped[repo]
	if r.number == mainBranchNumber {
		return b.branchSeq[repo] > r.seq || full && !b.unread[repo].branch.failed
	}
	_, unread := b.unread[repo]

	return b.polled[key].seq > r.seq || b.scopedSeq[repo] > r.seq || full && !unread
}

// headsOf is the pull requests whose head is the branch f pushed to, in the
// same repository.
func (b *board) headsOf(f Fact) []Item {
	var out []Item
	for _, pr := range b.snap.PullRequests {
		if pr.Forge == f.Forge && pr.Repo == f.Repo && pr.HeadBranch == f.Branch && !pr.CrossRepository {
			out = append(out, Item{ItemPullRequest, pr.Repo, pr.Number})
		}
	}

	return out
}

// basedOn is the pull requests whose base is the branch f pushed to, forks
// included: their base is in this repository.
func (b *board) basedOn(f Fact) []Item {
	var out []Item
	for _, pr := range b.snap.PullRequests {
		if pr.Forge == f.Forge && pr.Repo == f.Repo && pr.BaseBranch == f.Branch {
			out = append(out, Item{ItemPullRequest, pr.Repo, pr.Number})
		}
	}

	return out
}
