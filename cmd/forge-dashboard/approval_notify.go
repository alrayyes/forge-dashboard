package main

import (
	"cmp"
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// toldWaitsKept bounds the waits remembered. It is far more than can wait at
// once; forgetting the oldest only risks telling it again.
const toldWaitsKept = 1000

type approvalNotifier interface {
	WantsApprovals(ctx context.Context) bool
	ApprovalNeeded(ctx context.Context, n dashboard.ApprovalNotice)
}

// approvalNotify tells the owner, once per wait, that a pull request's run is
// held or that a deployment waits for their review. What it has told is kept in
// memory, so a delivery repeated after a restart tells again.
type approvalNotify struct {
	store    *settings.Store
	notifier approvalNotifier
	reader   func(context.Context, dashboard.Forge) (dashboard.ApprovalReader, bool)
	ownLogin func(context.Context, dashboard.Forge) string
	// slots is one wide: a wait's deliveries arrive together, and have to be
	// taken one at a time to be told once.
	slots chan struct{}

	mu   sync.Mutex
	told []string
}

func newApprovalNotify(store *settings.Store, notifier approvalNotifier,
	reader func(context.Context, dashboard.Forge) (dashboard.ApprovalReader, bool),
	ownLogin func(context.Context, dashboard.Forge) string,
) *approvalNotify {
	return &approvalNotify{store: store, notifier: notifier, reader: reader, ownLogin: ownLogin, slots: make(chan struct{}, 1)}
}

// RecordApproval takes s up without holding up its delivery.
func (n *approvalNotify) RecordApproval(ctx context.Context, s dashboard.ApprovalSignal) {
	queueDetached(ctx, n.slots, func(ctx context.Context) { n.handle(ctx, s) })
}

func (n *approvalNotify) handle(ctx context.Context, s dashboard.ApprovalSignal) {
	key := settings.WebhookDeliveryKey(string(s.Forge), s.Repo)
	if s.State == dashboard.ApprovalRunEnded {
		n.forget(fmt.Sprintf("%s run %d ", key, s.RunID))

		return
	}
	// Before any request: with the switch off nothing is read.
	if !n.notifier.WantsApprovals(ctx) || n.ignored(ctx, key) {
		return
	}
	notice := dashboard.ApprovalNotice{Forge: s.Forge, Repo: s.Repo, PullRequest: s.PullRequest}
	owner, name, _ := strings.Cut(s.Repo, "/")
	ours := s.HeadOwner == "" || strings.EqualFold(s.HeadOwner, owner)
	// A fork's branch isn't one of this repository's.
	if ours {
		notice.Branch = s.HeadBranch
	}
	if s.State == dashboard.ApprovalRunWaiting {
		if !n.claimReviews(ctx, s, key, owner, name) {
			return
		}
		notice.Deployment = true
	} else if !n.claim(key + " commit " + s.HeadSHA) {
		// Several workflows of one commit are one wait.
		return
	}
	// The default branch heads no pull request, though a fork's namesake may.
	if notice.PullRequest == 0 && s.HeadBranch != "" && (!ours || s.HeadBranch != s.DefaultBranch) {
		notice.PullRequest = n.pullRequestOf(ctx, s, owner, name)
	}
	n.notifier.ApprovalNeeded(ctx, notice)
}

// claimReviews reads s's waiting deployments and says whether one of them is
// the owner's to review and not yet told.
func (n *approvalNotify) claimReviews(ctx context.Context, s dashboard.ApprovalSignal, key, owner, name string) bool {
	reader, ok := n.readerFor(ctx, s.Forge)
	if !ok {
		return false
	}
	wait, err := reader.ReviewWait(ctx, owner, name, s.RunID)
	if err != nil {
		slog.WarnContext(ctx, "reading waiting deployments failed", "forge", s.Forge, "repo", s.Repo, "error", err)

		return false
	}
	var login string
	if !wait.Known && n.ownLogin != nil {
		login = n.ownLogin(ctx, s.Forge)
	}
	fresh := false
	for _, env := range wait.Environments {
		mine := env.CanApprove
		if !wait.Known {
			mine = login != "" && slices.ContainsFunc(env.Reviewers, func(r string) bool { return strings.EqualFold(r, login) })
		}
		if mine && n.claim(fmt.Sprintf("%s run %d environment %d", key, s.RunID, env.ID)) {
			fresh = true
		}
	}

	return fresh
}

func (n *approvalNotify) pullRequestOf(ctx context.Context, s dashboard.ApprovalSignal, owner, name string) int {
	reader, ok := n.readerFor(ctx, s.Forge)
	if !ok {
		return 0
	}
	number, err := reader.PullRequestForHead(ctx, owner, name, cmp.Or(s.HeadOwner, owner), s.HeadBranch, s.HeadSHA)
	if err != nil {
		// The notice still says which repository waits.
		slog.DebugContext(ctx, "finding a waiting run's pull request failed", "repo", s.Repo, "error", err)
	}

	return number
}

func (n *approvalNotify) readerFor(ctx context.Context, forge dashboard.Forge) (dashboard.ApprovalReader, bool) {
	if n.reader == nil {
		return nil, false
	}

	return n.reader(ctx, forge)
}

// ignored reports whether the repository has no row to open. A read that fails
// leaves the notice to be sent.
func (n *approvalNotify) ignored(ctx context.Context, key string) bool {
	ignored, err := n.store.IgnoredRepos(ctx)
	if err != nil {
		slog.WarnContext(ctx, "reading ignored repositories failed", "error", err)
	}

	return ignored[key].PRs
}

// claim remembers wait, and says whether it was new.
func (n *approvalNotify) claim(wait string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	if slices.Contains(n.told, wait) {
		return false
	}
	n.told = append(n.told, wait)
	if len(n.told) > toldWaitsKept {
		n.told = n.told[1:]
	}

	return true
}

// forget drops every wait that starts with prefix.
func (n *approvalNotify) forget(prefix string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.told = slices.DeleteFunc(n.told, func(wait string) bool { return strings.HasPrefix(wait, prefix) })
}
