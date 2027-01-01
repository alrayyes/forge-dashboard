package dashboard

import (
	"slices"
	"time"
)

// A thread opened again says its pull request has at least one open thread.
// Once the record proves that, a row that counts none counts one from the
// delivery at once. It never counts past one: the delivery doesn't say how many
// there are, and may come twice. The count is kept against a read begun before
// the delivery, until a thread of the pull request is resolved.

// openedThread is a shown open thread, kept against reads begun by seq.
type openedThread struct {
	seq uint64
	at  time.Time
}

// showThread puts a proven reopened thread on its pull request's row, and says
// whether that changed it. The pull request is still fetched.
func (b *board) showThread(c factArrived, at time.Time) bool {
	f := c.fact
	if f.Thread == "" {
		return false
	}
	key := pullRequestKey(f.Forge, f.Repo, f.Number)
	if f.Thread == ThreadResolved {
		delete(b.openedThreads, key)

		return false
	}
	if _, held := b.openedThreads[key]; !c.trusted || !held && len(b.openedThreads) >= maxPendingFacts {
		return false
	}
	i := slices.IndexFunc(b.snap.PullRequests, func(row PullRequest) bool {
		return row.Forge == f.Forge && row.Repo == f.Repo && row.Number == f.Number && row.UnresolvedThreads != nil
	})
	if i < 0 {
		return false
	}
	b.openedThreads[key] = openedThread{seq: c.seq, at: at}
	if *b.snap.PullRequests[i].UnresolvedThreads > 0 {
		return false
	}
	b.snap.PullRequests = slices.Clone(b.snap.PullRequests)
	countOpenThread(&b.snap.PullRequests[i])

	return true
}

// countOpenThread gives a row that counts no open thread one.
func countOpenThread(pr *PullRequest) {
	if pr.UnresolvedThreads != nil && *pr.UnresolvedThreads == 0 {
		one := 1
		pr.UnresolvedThreads = &one
	}
}

// keepShownThreads puts the shown open threads back, in place, on the rows of a
// read numbered seq that began before their delivery. A later read decides, and
// a row a later poll answered for keeps what that poll said.
func (b *board) keepShownThreads(prs []PullRequest, seq uint64, at time.Time) {
	if len(b.openedThreads) == 0 {
		return
	}
	for i := range prs {
		pr := &prs[i]
		key := pullRequestKey(pr.Forge, pr.Repo, pr.Number)
		p, held := b.openedThreads[key]
		if held && seq <= p.seq && at.Sub(p.at) < pendingLife && !b.polledSince(key, p.seq) {
			countOpenThread(pr)
		}
	}
}
