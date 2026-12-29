package dashboard

import (
	"cmp"
	"context"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"sync"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// targetQueue is what the deliveries of a burst asked to have fetched, by
// repository, until the debounced fetch for it runs. It starts empty and needs
// no setting up.
type targetQueue struct {
	mu    sync.Mutex
	repos map[string]*repoTargets
}

// repoTargets is one repository's part of a targetQueue. A queue with nothing
// in it stands for the whole repository, which is what a fetch that found none
// asked for before targets existed.
type repoTargets struct {
	whole  bool
	pulls  map[pullKey]PullRequestRef
	branch bool
}

// pullKey tells apart the pull requests of one queue, which a link from another
// repository's pull request can put in it.
type pullKey struct {
	repo   string
	number int
}

func (q *targetQueue) of(key string) *repoTargets {
	if q.repos == nil {
		q.repos = make(map[string]*repoTargets)
	}
	t, ok := q.repos[key]
	if !ok {
		t = &repoTargets{pulls: make(map[pullKey]PullRequestRef)}
		q.repos[key] = t
	}

	return t
}

// wantWhole has the next fetch of key read the whole repository, whatever else
// was asked for.
func (q *targetQueue) wantWhole(key string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.of(key).whole = true
}

func (q *targetQueue) want(key string, refs []PullRequestRef, branch bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	t := q.of(key)
	for _, ref := range refs {
		t.pulls[pullKey{ref.FullName, ref.Number}] = ref
	}
	t.branch = t.branch || branch
}

// take empties key's queue and returns it. A queue that held nothing comes
// back as the whole repository.
func (q *targetQueue) take(key string) repoTargets {
	q.mu.Lock()
	defer q.mu.Unlock()
	t, ok := q.repos[key]
	delete(q.repos, key)
	if !ok || t.whole || (len(t.pulls) == 0 && !t.branch) {
		return repoTargets{whole: true}
	}

	return *t
}

// RefreshTargetedDebounced is RefreshRepoDebounced for a delivery whose facts
// say which rows moved: it fetches those rows instead of the repository. The
// caller has already reported the facts that state a pull request or an issue
// open or not (Report). The rows are those the facts reach, fetched when the
// burst of deliveries for the repository is over, and in one request for the
// pull requests when the source can ask about many at once.
//
// It reports false, arming nothing, whenever the targets can't be named, and
// the caller then falls back to RefreshRepoDebounced: facts missing or not
// matched to rows (Unfiltered, Relisted), a row the board doesn't hold yet (a
// new or reopened pull request: nothing is created from a fact), a changed or
// reopened issue (issues are only read with their repository), or a source that can't read
// that row alone. A pull request's change reaches the issues it links, but an
// issue row holds nothing of the pull request, so those need no fetch.
//
// A closed issue in a repository with a parent that has sub-issues open, or an
// issue with a blocker open, also reports false: it may have been one of them,
// and only a read of the repository moves the counts.
//
// A targeted fetch that fails changes nothing, and has the repository fetched
// in full in its place, through the same debounce, minimum interval and budget
// hold as any webhook fetch.
func (a *Aggregator) RefreshTargetedDebounced(ctx context.Context, c RepoChange, owner, name string, attrs ...any) bool {
	refresher := a.repoRefresherFor(c.Forge)
	if refresher == nil {
		return false
	}
	// Before anything that leaves the delivery to a whole-repository read, which
	// can come too soon just the same.
	if c.QueueMoved && a.pendingRefresherFor(c.Forge) != nil {
		a.rereadQueue(ctx, c, owner, name, attrs)
	}
	if c.Unfiltered || c.Relisted || len(c.Facts) == 0 {
		return false
	}
	refs, branch, ok := a.wanted(c, refresher)
	if !ok {
		return false
	}
	if len(refs) == 0 && !branch {
		slog.Info("webhook facts need nothing fetched", append([]any{"forge", c.Forge, "repo", c.Repo}, attrs...)...)

		return true
	}

	key := string(c.Forge) + "/" + c.Repo
	a.targets.want(key, refs, branch)

	return a.debounce.Submit(ctx, key, a.dueRepo(ctx, c.Forge, owner, name, c.Repo, attrs))
}

// rowsMoved is the rows f reaches, reporting f to the board on the way. A fact
// that states a pull request or an issue open or not is only read: whoever took
// the delivery reported it as it arrived, and this runs later, on a goroutine
// that a newer delivery can overtake, so reporting it again would let a late
// close hide what has since reopened (#7164). A branch rule is only read too:
// the first fact of a ruleset delivery, reported again, would take back the
// statements that followed it.
func (a *Aggregator) rowsMoved(f Fact) []Item {
	if !f.statesSubject() && f.Kind != FactBranchRule {
		return a.Report(f)
	}
	a.mu.RLock()
	defer a.mu.RUnlock()

	return a.toFetch(f)
}

// holdsIssueClosingMoves reports whether an issue the board holds in repo has
// sub-issues still open or a blocker still open: a close elsewhere may be one
// of those, and only a read of the repository moves the counts.
func (a *Aggregator) holdsIssueClosingMoves(forge Forge, repo string) bool {
	return slices.ContainsFunc(a.Get().Issues, func(i Issue) bool {
		if i.Forge != forge || i.Repo != repo {
			return false
		}

		return i.BlockedBy != nil || (i.SubIssues != nil && i.SubIssues.Done < i.SubIssues.Total)
	})
}

// targetsOf is what fact f needs fetched. It is false when something it reaches
// can't be fetched alone.
func (a *Aggregator) targetsOf(f Fact) ([]Item, bool) {
	items := a.rowsMoved(f)
	derived := f.Kind != FactIssueChanged && f.Kind != FactIssueReopened && f.Kind != FactComment
	held := a.Get()
	out := items[:0:0]
	for _, it := range items {
		switch it.Kind {
		case ItemPullRequest:
			if !slices.ContainsFunc(held.PullRequests, func(pr PullRequest) bool {
				return pr.Forge == f.Forge && pr.Repo == it.Repo && pr.Number == it.Number
			}) {
				return nil, false
			}
		case ItemMainBranch:
		case ItemIssueRow:
			if !derived {
				return nil, false
			}

			continue
		default:
			return nil, false
		}
		out = append(out, it)
	}

	return out, true
}

// dueRepo is what runs when the burst of deliveries for a repository is over:
// the fetch of what they asked for. It waits, as a whole-repository fetch does,
// for the repository's share of the budget to reset.
func (a *Aggregator) dueRepo(ctx context.Context, forge Forge, owner, name, fullName string, attrs []any) func() {
	refresher := a.repoRefresherFor(forge)
	key := string(forge) + "/" + fullName
	var refresh func()
	refresh = func() {
		if reset, held := a.scopedHold(ctx, forge, owner, name); held {
			slog.Info("webhook refresh waits for the budget to reset", "forge", forge, "repo", fullName, "resets_at", reset)
			a.debounce.deferUntil(ctx, key, reset.Add(backoffBuffer), refresh)

			return
		}
		t := a.targets.take(key)
		if t.whole {
			a.fetchRepo(ctx, refresher, forge, owner, name, fullName, refresh, attrs...)

			return
		}
		if !a.fetchTargets(ctx, refresher, forge, owner, name, fullName, t, attrs) {
			// Nothing was removed. The item stays asked for, as part of the
			// repository's own fetch.
			a.targets.wantWhole(key)
			a.debounce.Submit(ctx, key, refresh)
		}
	}

	return refresh
}

// fetchTargets reads what t names and merges it. It reports whether every
// target was answered.
func (a *Aggregator) fetchTargets(ctx context.Context, refresher RepoRefresher, forge Forge, owner, name, fullName string, t repoTargets, attrs []any) bool {
	scoped := scopedRefreshContext(ctx, fullName)
	webhook := apistats.KindFrom(scoped) == apistats.KindScopedWebhook
	started := a.now()
	tallied, tally := apistats.WithTally(scoped)

	ok := true
	if len(t.pulls) > 0 {
		refs := slices.SortedFunc(maps.Values(t.pulls), func(x, y PullRequestRef) int {
			return cmp.Or(cmp.Compare(x.FullName, y.FullName), x.Number-y.Number)
		})
		ok = a.fetchPulls(tallied, forge, fullName, refs, attrs)
	}
	if t.branch && !a.fetchBranch(tallied, refresher, forge, owner, name, fullName) {
		ok = false
	}
	if webhook {
		a.chargeWebhook(forge, owner, name, string(forge)+"/"+fullName, started, tally.Spent().GraphQL)
	}

	return ok
}

// fetchPulls asks the source about refs in one batch and merges the answers it
// has, including those of a call that failed part of the way.
func (a *Aggregator) fetchPulls(ctx context.Context, forge Forge, fullName string, refs []PullRequestRef, attrs []any) bool {
	batch := a.pendingRefresherFor(forge)
	if batch == nil {
		return false
	}
	seq := a.beginRead(forge)
	defer a.openReads.end(seq, forge)
	res, err := batch.RefreshPending(ctx, refs)
	if err != nil {
		slog.Warn("targeted refresh failed", append([]any{"forge", forge, "repo", fullName, "pull_requests", len(refs), "error", err}, attrs...)...)
		a.noteFailedRefresh(ctx, forge, fullName, err)
	}
	a.mergePendingResult(ctx, forge, seq, res)

	return err == nil && len(res.Failed) == 0 && len(res.Pulls)+len(res.Closed) == len(refs)
}

// fetchBranch re-reads the default branch and merges it alone.
func (a *Aggregator) fetchBranch(ctx context.Context, refresher RepoRefresher, forge Forge, owner, name, fullName string) bool {
	seq := a.beginRead(forge)
	defer a.openReads.end(seq, forge)
	row, ok := a.fetchMainBranch(ctx, refresher, forge, owner, name, fullName)
	if !ok || row == nil {
		return false
	}
	a.mergeRead(ctx, forge, seq, readRows{}, branchRead{forge: forge, seq: seq, fullName: fullName, branch: *row})

	return true
}

// wanted is the pull requests and whether the default branch the facts of c
// need fetched, and false when any of them can't be fetched alone.
func (a *Aggregator) wanted(c RepoChange, refresher RepoRefresher) ([]PullRequestRef, bool, bool) {
	_, canBranch := refresher.(MainBranchRefresher)
	canPull := a.pendingRefresherFor(c.Forge) != nil
	var refs []PullRequestRef
	var branch bool
	for _, f := range c.Facts {
		if f.Kind == FactIssueClosed && a.holdsIssueClosingMoves(f.Forge, f.Repo) {
			return nil, false, false
		}
		items, ok := a.targetsOf(f)
		if !ok {
			return nil, false, false
		}
		for _, it := range items {
			switch {
			case it.Kind == ItemPullRequest && canPull:
				owner, name, _ := strings.Cut(it.Repo, "/")
				refs = append(refs, PullRequestRef{Forge: c.Forge, Owner: owner, Name: name, FullName: it.Repo, Number: it.Number})
			case it.Kind == ItemMainBranch && canBranch:
				branch = true
			default:
				return nil, false, false
			}
		}
	}
	if c.QueueMoved && canPull {
		refs = append(refs, a.queuedRefs(c.Forge, c.Repo)...)
	}

	return refs, branch, true
}

// queuedRefs is the pull requests of repo the board shows waiting in a merge
// queue. A delivery names one, and the others move with it.
func (a *Aggregator) queuedRefs(forge Forge, repo string) []PullRequestRef {
	var refs []PullRequestRef
	owner, name, _ := strings.Cut(repo, "/")
	for _, pr := range a.Get().PullRequests {
		if pr.Forge == forge && pr.Repo == repo && pr.queued() {
			refs = append(refs, PullRequestRef{Forge: forge, Owner: owner, Name: name, FullName: repo, Number: pr.Number})
		}
	}

	return refs
}
