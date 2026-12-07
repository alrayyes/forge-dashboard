package dashboard

import (
	"slices"
	"time"
)

// A check fact the record proves reliable makes the pull requests of its commit
// doubtful and has them fetched. It does not set what a row shows: a row holds
// counts of checks, not the checks, so a fact can't say what the counts are now.

// recheckLife is how long a pull request says it is being rechecked at most, if
// no read comes to replace it.
const recheckLife = 5 * time.Minute

// recheck is a pull request made doubtful at the time at, by the latest fact
// that arrived after the fetch numbered seq began. A further fact renews seq
// and not at, so recheckLife is counted from the first.
type recheck struct {
	forge  Forge
	repo   string
	number int
	seq    uint64
	at     time.Time
}

// markRechecking notes each pull request among reached as doubtful, and says
// whether any was newly so.
func (b *board) markRechecking(c factArrived, reached []Item, at time.Time) bool {
	var marked bool
	for _, item := range reached {
		if item.Kind != ItemPullRequest {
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
	changed := false
	for _, pr := range b.snap.PullRequests {
		key := pullRequestKey(pr.Forge, pr.Repo, pr.Number)
		_, doubtful := b.rechecking[key]
		rows[key] = true
		changed = changed || pr.Rechecking != doubtful
	}
	for key := range b.rechecking {
		if !rows[key] {
			delete(b.rechecking, key)
		}
	}
	if !changed {
		return
	}
	next := slices.Clone(b.snap.PullRequests)
	for i := range next {
		_, next[i].Rechecking = b.rechecking[pullRequestKey(next[i].Forge, next[i].Repo, next[i].Number)]
	}
	// A stack's counts are only as reliable as every member's, so they follow.
	b.stacks = b.stacks.Annotate(next)
	b.snap.PullRequests = next
}

// rereadSince says whether a read begun after r's fact has written the row: a
// poll that answered for it, a scoped read of its repository, or a full read of
// its forge that read the repository.
func (b *board) rereadSince(key string, r recheck) bool {
	repo := repoKey{r.forge, r.repo}
	_, unread := b.unread[repo]

	return b.polled[key].seq > r.seq || b.scopedSeq[repo] > r.seq || b.fullSeq[r.forge] > r.seq && !unread
}

// headsOf is the pull requests whose head is the branch f pushed to, in the
// same repository. Only these count towards trusting a push: a pull request's
// base commit is compared too, but nothing marks on it yet.
func (b *board) headsOf(f Fact) []Item {
	var out []Item
	for _, pr := range b.snap.PullRequests {
		if pr.Forge == f.Forge && pr.Repo == f.Repo && pr.HeadBranch == f.Branch && !pr.CrossRepository {
			out = append(out, Item{ItemPullRequest, pr.Repo, pr.Number})
		}
	}

	return out
}
