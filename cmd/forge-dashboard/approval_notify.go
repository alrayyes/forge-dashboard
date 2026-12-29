package main

import (
	"cmp"
	"context"
	"fmt"
	"log/slog"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

type approvalNotifier interface {
	WantsApprovals(ctx context.Context) bool
	ApprovalNeeded(ctx context.Context, n dashboard.ApprovalNotice)
}

// approvalNotify tells the owner, once per wait, that a pull request's run is
// held or that a deployment waits for their review. What it has told is kept in
// the store, so a restart doesn't tell it again.
type approvalNotify struct {
	store    *settings.Store
	notifier approvalNotifier
	reader   func(context.Context, dashboard.Forge) (dashboard.ApprovalReader, bool)
	// slots is one wide: a wait's deliveries arrive together, and have to be
	// taken one at a time to be told once.
	slots chan struct{}
}

func newApprovalNotify(store *settings.Store, notifier approvalNotifier,
	reader func(context.Context, dashboard.Forge) (dashboard.ApprovalReader, bool),
) *approvalNotify {
	return &approvalNotify{store: store, notifier: notifier, reader: reader, slots: make(chan struct{}, 1)}
}

// RecordApproval takes s up without holding up its delivery.
func (n *approvalNotify) RecordApproval(ctx context.Context, s dashboard.ApprovalSignal) {
	queueDetached(ctx, n.slots, func(ctx context.Context) { n.handle(ctx, s) })
}

func (n *approvalNotify) handle(ctx context.Context, s dashboard.ApprovalSignal) {
	key := settings.WebhookDeliveryKey(string(s.Forge), s.Repo)
	if s.State == dashboard.ApprovalRunEnded {
		if err := n.store.ForgetApprovalWaits(ctx, fmt.Sprintf("%s run %d ", key, s.RunID)); err != nil {
			slog.WarnContext(ctx, "forgetting ended approval waits failed", "repo", s.Repo, "error", err)
		}

		return
	}
	// Before any request: with the switch off nothing is read.
	if !n.notifier.WantsApprovals(ctx) || n.ignored(ctx, key) {
		return
	}
	notice := dashboard.ApprovalNotice{Forge: s.Forge, Repo: s.Repo, PullRequest: s.PullRequest}
	owner, name, _ := strings.Cut(s.Repo, "/")
	if s.State == dashboard.ApprovalRunWaiting {
		if !n.claimReviews(ctx, s, key, owner, name) {
			return
		}
		notice.Deployment = true
	} else if !n.claim(ctx, key+" commit "+s.HeadSHA) {
		// Several workflows of one commit are one wait.
		return
	}
	s = n.headOf(ctx, s, owner, name)
	ours := s.HeadOwner == "" || strings.EqualFold(s.HeadOwner, owner)
	// A fork's branch isn't one of this repository's.
	if ours {
		notice.Branch = s.HeadBranch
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
	fresh := false
	for _, env := range wait.Environments {
		// A reviewer is told even where only the forge lets them approve.
		if env.Reviewer && n.claim(ctx, fmt.Sprintf("%s run %d environment %d", key, s.RunID, env.ID)) {
			fresh = true
		}
	}

	return fresh
}

// headOf is s with a head it can be told by. A waiting run's delivery that
// names no head repository takes the run's own answer, and with none no branch
// is named: it may be a fork's.
func (n *approvalNotify) headOf(ctx context.Context, s dashboard.ApprovalSignal, owner, name string) dashboard.ApprovalSignal {
	if s.HeadOwner != "" || s.PullRequest != 0 || s.State != dashboard.ApprovalRunWaiting {
		return s
	}
	var headOwner, headBranch string
	if reader, ok := n.readerFor(ctx, s.Forge); ok {
		var err error
		if headOwner, headBranch, err = reader.RunHead(ctx, owner, name, s.RunID); err != nil {
			slog.DebugContext(ctx, "reading a waiting run's head failed", "repo", s.Repo, "error", err)
		}
	}
	if headOwner == "" {
		headBranch = ""
	}
	s.HeadOwner, s.HeadBranch = headOwner, headBranch

	return s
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

// claim remembers wait, and says whether it was new. A store that can't say
// leaves it untold, so a wait is never told twice.
func (n *approvalNotify) claim(ctx context.Context, wait string) bool {
	fresh, err := n.store.ClaimApprovalWait(ctx, wait)
	if err != nil {
		slog.WarnContext(ctx, "claiming an approval wait failed", "error", err)
	}

	return fresh
}
