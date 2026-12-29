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

// rereadQueue has the queued rows of a repository, and the pull requests c
// names, read once more after queueSettle. A newer delivery puts the read off.
// Neither the webhook minimum interval nor the repository's pacing applies:
// either could hold this read back past the point of it. A held budget skips it.
//
// It asks for nothing but what c names, so it covers a delivery the targeted
// path can't take, such as the dequeued one of a pull request whose merge has
// already taken it off the board.
func (a *Aggregator) rereadQueue(ctx context.Context, c RepoChange, owner, name string, attrs []any) {
	refresher := a.repoRefresherFor(c.Forge)
	key := string(c.Forge) + "/" + c.Repo
	var named []PullRequestRef
	for _, f := range c.Facts {
		if f.Kind == FactPullRequestChanged && f.Repo == c.Repo {
			named = append(named, PullRequestRef{Forge: c.Forge, Owner: owner, Name: name, FullName: c.Repo, Number: f.Number})
		}
	}
	a.queueRereads.want(key, named, false)
	a.debounce.replace(ctx, key+"#queue", queueSettle, func() {
		// Empty when an earlier read took what this one was armed for.
		pulls := a.queueTargets(c.Forge, owner, name, c.Repo, a.queueRereads.take(key).pulls)
		if len(pulls) == 0 {
			return
		}
		// A spent budget is read when it resets, by the delivery's own fetch or
		// the next refresh.
		if _, held := a.scopedHold(ctx, c.Forge, owner, name); held {
			return
		}
		if !a.fetchTargets(ctx, refresher, c.Forge, owner, name, c.Repo, repoTargets{pulls: pulls}, attrs) {
			a.targets.wantWhole(key)
			a.debounce.Submit(ctx, key, a.dueRepo(ctx, c.Forge, owner, name, c.Repo, attrs))
		}
	})
}

// queueTargets is the pull requests of repo the board holds that are queued or
// among named. One that has left the board since it was named isn't asked about.
func (a *Aggregator) queueTargets(forge Forge, owner, name, repo string, named map[pullKey]PullRequestRef) map[pullKey]PullRequestRef {
	pulls := make(map[pullKey]PullRequestRef)
	for _, pr := range a.Get().PullRequests {
		if pr.Forge != forge || pr.Repo != repo {
			continue
		}
		k := pullKey{repo, pr.Number}
		if _, ok := named[k]; ok || pr.queued() {
			pulls[k] = PullRequestRef{Forge: forge, Owner: owner, Name: name, FullName: repo, Number: pr.Number}
		}
	}

	return pulls
}
