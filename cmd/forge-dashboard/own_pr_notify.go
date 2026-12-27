package main

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

const ownPRSendLimit = 30 * time.Second

type ownPRNotifier interface {
	OwnPullRequest(ctx context.Context, forge dashboard.Forge, repo string, number int, kind push.OwnPullRequestKind)
}

// ownPRNotify tells the owner when a pull request of theirs gets changes
// requested, fails its checks, conflicts or drops out of a merge queue (#8781,
// #8765). It watches the board's
// publications, so it reads no forge. What it has told is kept in the store.
// handle is for one goroutine.
type ownPRNotify struct {
	store    *settings.Store
	notifier ownPRNotifier
	login    func(ctx context.Context, forge dashboard.Forge) string
	boards   chan dashboard.Snapshot
	// read is the repositories already read once since the start. The first
	// read of one is silent.
	read map[ownRepo]bool
	// unread is what the first read of a pull request couldn't answer. Its
	// first answer is as old as that read, so it is silent too.
	unread map[settings.OwnPullRequestTold]bool
}

type ownRepo struct {
	forge dashboard.Forge
	repo  string
}

func newOwnPRNotify(store *settings.Store, notifier ownPRNotifier,
	login func(ctx context.Context, forge dashboard.Forge) string,
) *ownPRNotify {
	return &ownPRNotify{
		store: store, notifier: notifier, login: login,
		boards: make(chan dashboard.Snapshot, 1), read: map[ownRepo]bool{},
		unread: map[settings.OwnPullRequestTold]bool{},
	}
}

// Observe takes up snap without blocking. A board not yet handled is replaced:
// only the newest state matters. The aggregator calls it one at a time.
func (n *ownPRNotify) Observe(snap dashboard.Snapshot) {
	select {
	case <-n.boards:
	default:
	}
	select {
	case n.boards <- snap:
	default:
	}
}

// Run handles each observed board until ctx ends.
func (n *ownPRNotify) Run(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case snap := <-n.boards:
			n.handle(ctx, snap)
		}
	}
}

// handle notifies of what is new on snap. A forge whose rows are saved ones,
// that didn't answer, or whose login isn't known yet is left for later.
func (n *ownPRNotify) handle(ctx context.Context, snap dashboard.Snapshot) {
	// What the store holds is read each time: saving another Forgejo address
	// empties it. A write skipped on a stale copy would lose a notice.
	told, err := n.store.OwnPullRequestsTold(ctx)
	if err != nil {
		slog.WarnContext(ctx, "reading told pull requests failed", "error", err)

		return
	}
	connected, starting, logins := n.readable(ctx, snap)
	listed := map[ownRepo]bool{}
	for _, r := range snap.Repos {
		listed[ownRepo{r.Forge, r.FullName}] = true
	}
	// A repository no longer followed, or of a forge disconnected or starting
	// over, starts quiet again.
	for r := range n.read {
		if !connected[r.forge] || starting[r.forge] || (logins[r.forge] != "" && !listed[r]) {
			delete(n.read, r)
		}
	}
	for _, pr := range snap.PullRequests {
		me := logins[pr.Forge]
		// A draft waits on nobody yet.
		if me == "" || pr.Draft || !strings.EqualFold(pr.Author, me) {
			continue
		}
		first := !n.read[ownRepo{pr.Forge, pr.Repo}]
		n.handleOwn(ctx, pr, told, first)
	}
	// A repository whose list failed has not been read yet: its rows are
	// missing, not closed.
	for _, r := range snap.Repos {
		if logins[r.Forge] != "" && !r.PullsUnread() {
			n.read[ownRepo{r.Forge, r.FullName}] = true
		}
	}
}

// readable is the forges snap has connected, those still on saved rows, and the
// owner's login on each one that answered.
func (n *ownPRNotify) readable(ctx context.Context, snap dashboard.Snapshot,
) (connected, starting map[dashboard.Forge]bool, logins map[dashboard.Forge]string) {
	connected, starting = map[dashboard.Forge]bool{}, map[dashboard.Forge]bool{}
	logins = map[dashboard.Forge]string{}
	for _, f := range snap.Forges {
		connected[f.Forge] = true
		starting[f.Forge] = f.Starting
		if f.Reachable && !f.Starting {
			logins[f.Forge] = n.login(ctx, f.Forge)
		}
	}

	return connected, starting, logins
}

// handleOwn notes each kind pr answers for.
func (n *ownPRNotify) handleOwn(ctx context.Context, pr dashboard.PullRequest,
	known map[settings.OwnPullRequestTold]bool, first bool,
) {
	states := ownPRStates(pr)
	for _, kind := range []push.OwnPullRequestKind{push.OwnChangesRequested, push.OwnChecksFailed, push.OwnConflict, push.OwnDequeued} {
		told := settings.OwnPullRequestTold{Forge: string(pr.Forge), Repo: pr.Repo, Number: pr.Number, Kind: string(kind)}
		if first && ownPRUnread(pr, kind) {
			n.unread[told] = true
		}
		open, answered := states[kind]
		if answered && open != known[told] {
			n.note(ctx, pr, told, open, first || n.unread[told])
		}
		if !ownPRUnread(pr, kind) {
			delete(n.unread, told)
		}
	}
}

// ownPRUnread reports whether the read said nothing about kind. Checks that are
// running are an answer: they haven't failed.
func ownPRUnread(pr dashboard.PullRequest, kind push.OwnPullRequestKind) bool {
	switch kind {
	case push.OwnChangesRequested:
		return pr.Review == nil
	case push.OwnChecksFailed:
		return pr.CI == dashboard.CINone || pr.CI == dashboard.CICancelled
	case push.OwnConflict:
		return unconfirmedConflict(pr) || pr.MergeStatus == dashboard.MergeChecking ||
			(pr.MergeStatus == dashboard.MergeUnknown && !pr.ForgeSaysBehind)
	}

	return false
}

// unconfirmedConflict is a Forgejo row that conflicts only because its flag
// stayed false, which proves nothing either way.
func unconfirmedConflict(pr dashboard.PullRequest) bool {
	return pr.MergeStatus == dashboard.MergeConflicting && pr.ConflictConfirmed != nil && !*pr.ConflictConfirmed
}

// ownPRStates is what pr says for certain: true for a kind that waits on its
// author, false for one that doesn't. A kind the read can't answer, such as
// checks still running, is left out, so it is neither news nor a recovery.
func ownPRStates(pr dashboard.PullRequest) map[push.OwnPullRequestKind]bool {
	// The board leaves out a removal the owner made themselves.
	states := map[push.OwnPullRequestKind]bool{
		push.OwnDequeued: pr.MergeQueuePlace != nil && pr.MergeQueuePlace.State == dashboard.MergeQueueDropped,
	}
	if pr.Review != nil {
		states[push.OwnChangesRequested] = pr.Review.Decision == dashboard.ReviewChangesRequested
	}
	switch pr.CI {
	case dashboard.CIFailure:
		states[push.OwnChecksFailed] = true
	case dashboard.CISuccess:
		states[push.OwnChecksFailed] = false
	case dashboard.CIPending, dashboard.CINone, dashboard.CICancelled:
	}
	switch pr.MergeStatus {
	case dashboard.MergeConflicting:
		if !unconfirmedConflict(pr) {
			states[push.OwnConflict] = true
		}
	case dashboard.MergeMergeable, dashboard.MergeUnstable, dashboard.MergeBlocked:
		states[push.OwnConflict] = false
	case dashboard.MergeUnknown:
		if pr.ForgeSaysBehind {
			states[push.OwnConflict] = false
		}
	case dashboard.MergeChecking:
	}

	return states
}

// note records one kind of pr and notifies when it is new. It is claimed even
// when nothing is sent, so that restoring a hidden pull request or turning a
// switch on later tells nothing old.
func (n *ownPRNotify) note(ctx context.Context, pr dashboard.PullRequest, told settings.OwnPullRequestTold, open, silent bool) {
	if !open {
		if err := n.store.ForgetOwnPullRequest(ctx, told); err != nil {
			slog.WarnContext(ctx, "forgetting a told pull request failed", "repo", pr.Repo, "error", err)
		}

		return
	}
	fresh, err := n.store.ClaimOwnPullRequest(ctx, told)
	if err != nil {
		slog.WarnContext(ctx, "claiming a pull request notice failed", "repo", pr.Repo, "error", err)

		return
	}
	if !fresh || silent || n.quiet(ctx, pr) {
		return
	}
	sendCtx, cancel := context.WithTimeout(ctx, ownPRSendLimit)
	defer cancel()
	n.notifier.OwnPullRequest(sendCtx, pr.Forge, pr.Repo, pr.Number, push.OwnPullRequestKind(told.Kind))
}

// quiet reports whether the owner keeps pr off the board: hidden, or on a
// repository ignored for pull requests. A dependency pull request is the bot's,
// even when it runs as the owner. A read that fails leaves the notice to be
// sent.
func (n *ownPRNotify) quiet(ctx context.Context, pr dashboard.PullRequest) bool {
	creds, err := n.store.Get(ctx)
	if err != nil {
		slog.DebugContext(ctx, "reading the Renovate authors failed", "error", err)
	}
	if dashboard.KindOf(pr, creds.RenovateAuthors) == dashboard.KindDependency {
		return true
	}
	ignored, err := n.store.IgnoredRepos(ctx)
	if err != nil {
		slog.WarnContext(ctx, "reading ignored repositories failed", "error", err)
	}
	if ignored[settings.WebhookDeliveryKey(string(pr.Forge), pr.Repo)].PRs {
		return true
	}
	hidden, err := n.store.HiddenPullRequests(ctx, time.Now())
	if err != nil {
		slog.WarnContext(ctx, "reading hidden pull requests failed", "error", err)
	}
	_, ok := hidden[settings.AutoMergeKey(string(pr.Forge), pr.Repo, pr.Number)]

	return ok
}
