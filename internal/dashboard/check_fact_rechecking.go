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

// recheck is a pull request made doubtful by a fact that arrived after the
// fetch numbered seq began, at the time at.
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
		if _, already := b.rechecking[key]; !already {
			marked = true
		}
		b.rechecking[key] = recheck{c.fact.Forge, item.Repo, item.Number, c.seq, at}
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
	changed := slices.ContainsFunc(b.snap.PullRequests, func(pr PullRequest) bool {
		_, doubtful := b.rechecking[pullRequestKey(pr.Forge, pr.Repo, pr.Number)]

		return pr.Rechecking != doubtful
	})
	if !changed && len(b.rechecking) == 0 {
		return
	}
	rows := slices.Clone(b.snap.PullRequests)
	held := map[string]bool{}
	for i := range rows {
		key := pullRequestKey(rows[i].Forge, rows[i].Repo, rows[i].Number)
		_, rows[i].Rechecking = b.rechecking[key]
		held[key] = rows[i].Rechecking
	}
	for key := range b.rechecking {
		if !held[key] {
			delete(b.rechecking, key)
		}
	}
	b.snap.PullRequests = rows
}

// rereadSince says whether a read begun after r's fact has written the row: a
// poll that answered for it, a scoped read of its repository, or a full read of
// its forge that read the repository.
func (b *board) rereadSince(key string, r recheck) bool {
	repo := repoKey{r.forge, r.repo}
	_, unread := b.unread[repo]

	return b.polled[key].seq > r.seq || b.scopedSeq[repo] > r.seq || b.fullSeq[r.forge] > r.seq && !unread
}
