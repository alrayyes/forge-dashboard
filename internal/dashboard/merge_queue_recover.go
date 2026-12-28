package dashboard

import (
	"context"
	"log/slog"
	"slices"
	"strings"
)

// QueueExitReader is implemented by a ForgeClient, and by the Source over it,
// that can say from a pull request's own history why it left its merge queue
// without merging. found is false when there is no such removal: it merged, it
// is queued again, or the history says nothing.
type QueueExitReader interface {
	ReadQueueExit(ctx context.Context, owner, name string, number int) (exit QueueExit, found bool, err error)
}

// RemovedBy reports whether e is login taking the pull request out themselves,
// which the board says nothing about.
func (e QueueExit) RemovedBy(login string) bool {
	return e.Reason == MergeQueueRemoved && login != "" && strings.EqualFold(e.By, login)
}

// vanishedFromQueue is those of prs that were queued at the head they still
// have, are no longer, and have no delivery to say why.
func (b *board) vanishedFromQueue(prs []PullRequest) []PullRequest {
	queued := make(map[queueKey]string)
	for _, pr := range b.snap.PullRequests {
		if pr.queued() {
			queued[queueKeyOf(pr)] = pr.HeadSHA
		}
	}

	var gone []PullRequest
	for _, pr := range prs {
		if pr.queued() || pr.dropped() || pr.HeadSHA == "" {
			continue
		}
		key := queueKeyOf(pr)
		if _, held := b.queueDrops[key]; held {
			continue
		}
		head := queued[key]
		if seen, ok := b.queueSeen[key]; ok {
			head = seen.head
		}
		if head == pr.HeadSHA {
			gone = append(gone, pr)
		}
	}

	return gone
}

// explainQueueExits asks the forge why each pull request of prs that left its
// merge queue did, before the read that says so is applied: a delivery was
// missed, or the repository sends none. A repository with no queue never has a
// row queued, so it costs nothing.
func (a *Aggregator) explainQueueExits(ctx context.Context, forge Forge, prs []PullRequest) {
	i := slices.IndexFunc(a.sources, func(s Source) bool { return s.Forge() == forge })
	if i < 0 {
		return
	}
	reader, ok := a.sources[i].(QueueExitReader)
	if !ok {
		return
	}

	a.mu.RLock()
	gone := a.vanishedFromQueue(prs)
	a.mu.RUnlock()

	for _, pr := range gone {
		a.explainQueueExit(ctx, reader, pr)
	}
}

func (a *Aggregator) explainQueueExit(ctx context.Context, reader QueueExitReader, pr PullRequest) {
	owner, name, _ := strings.Cut(pr.Repo, "/")
	exit, found, err := reader.ReadQueueExit(ctx, owner, name, pr.Number)
	if err != nil {
		slog.Warn("reading why a pull request left its merge queue failed", "forge", pr.Forge, "repo", pr.Repo, "number", pr.Number, "error", err)
	}
	if found && a.ownLogin != nil {
		exit.Quiet = exit.RemovedBy(a.ownLogin(ctx, pr.Forge))
	}
	key := queueKeyOf(pr)

	a.mu.Lock()
	next := a.clone()
	wrote := false
	_, delivered := next.queueDrops[key]
	switch {
	case delivered:
		// The delivery arrived meanwhile, and says it better.
	case err != nil:
		// Kept, so the next read asks again.
		if _, seen := next.queueSeen[key]; !seen {
			next.seeQueued(key, pr.HeadSHA, a.now())
		}
	case !found:
		delete(next.queueSeen, key)
	default:
		wrote = next.leaveQueue(pr.Forge, pr.Repo, exit, a.currentSeq(), a.now())
	}
	a.board = next
	a.mu.Unlock()
	if wrote {
		a.notify(next.snap)
	}
}

// WithOwnLogins gives the aggregator the signed-in user's login on a forge, so
// a removal from a merge queue they made themselves says nothing.
func WithOwnLogins(login func(ctx context.Context, forge Forge) string) AggregatorOption {
	return func(a *Aggregator) { a.ownLogin = login }
}
