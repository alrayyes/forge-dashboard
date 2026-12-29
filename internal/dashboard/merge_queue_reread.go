package dashboard

import (
	"context"
	"time"
)

// queueSettle is how long after a delivery that moved a merge queue its rows
// are read a second time. A forge renumbers the queue after it sends the
// delivery, so the first read can come too soon, and it sends nothing once it
// has.
const queueSettle = 20 * time.Second

// rereadQueue has the queued rows of a repository, and the pull requests of
// named, read once more after queueSettle. A newer delivery puts the read off,
// and is read itself in the meantime. The minimum interval doesn't apply: it
// would hold this read back past the point of it.
func (a *Aggregator) rereadQueue(ctx context.Context, forge Forge, owner, name, fullName string, named []PullRequestRef, attrs []any) {
	refresher := a.repoRefresherFor(forge)
	key := string(forge) + "/" + fullName
	a.queueRereads.want(key, named, false)
	a.debounce.replace(ctx, key+"#queue", queueSettle, func() {
		t := a.queueRereads.take(key)
		// A spent budget is read when it resets, by the delivery's own fetch or
		// the next refresh.
		if _, held := a.scopedHold(ctx, forge, owner, name); held {
			return
		}
		for _, ref := range a.queuedRefs(forge, fullName) {
			t.pulls[pullKey{ref.FullName, ref.Number}] = ref
		}
		if !a.fetchTargets(ctx, refresher, forge, owner, name, fullName, t, attrs) {
			a.targets.wantWhole(key)
			a.debounce.Submit(ctx, key, a.dueRepo(ctx, forge, owner, name, fullName, attrs))
		}
	})
}
