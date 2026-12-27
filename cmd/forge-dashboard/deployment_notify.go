package main

import (
	"context"
	"log/slog"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

type deploymentNotifier interface {
	DeploymentFailed(ctx context.Context, forge dashboard.Forge, repo, environment string)
}

// deploymentNotify tells the owner when a deployment fails (#8781). It watches
// the board's publications, so it reads no forge. An environment is told once,
// until a deployment to it succeeds, and that is kept in the store. handle is
// for one goroutine.
type deploymentNotify struct {
	store    *settings.Store
	notifier deploymentNotifier
	boards   chan dashboard.Snapshot
	// started is when the server started. A repository's first read tells only
	// of what failed after it: an older failure isn't news.
	started time.Time
	// read is the repositories whose deployments were read since the start.
	// One that started over is kept as false, and its next read is silent.
	read map[ownRepo]bool
}

func newDeploymentNotify(store *settings.Store, notifier deploymentNotifier, started time.Time) *deploymentNotify {
	return &deploymentNotify{
		store: store, notifier: notifier, started: started,
		boards: make(chan dashboard.Snapshot, 1), read: map[ownRepo]bool{},
	}
}

// Observe takes up snap without blocking, replacing a board not yet handled.
// The aggregator calls it one at a time.
func (n *deploymentNotify) Observe(snap dashboard.Snapshot) {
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
func (n *deploymentNotify) Run(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case snap := <-n.boards:
			n.handle(ctx, snap)
		}
	}
}

// handle notifies of the failures that are new on snap. A row on saved data, or
// whose deployments weren't read, says nothing.
func (n *deploymentNotify) handle(ctx context.Context, snap dashboard.Snapshot) {
	told, err := n.store.FailedDeploymentsTold(ctx)
	if err != nil {
		slog.WarnContext(ctx, "reading told deployments failed", "error", err)

		return
	}
	answering := n.startOver(snap)
	for _, row := range snap.MainBranches {
		if !answering[row.Forge] || !row.DeploymentsRead || row.StaleSince != nil {
			continue
		}
		key := ownRepo{row.Forge, row.FullName}
		read, known := n.read[key]
		n.read[key] = true
		for _, d := range row.Deployments {
			env := settings.FailedDeploymentTold{Forge: string(row.Forge), Repo: row.FullName, Environment: d.Environment}
			if failed := d.State == dashboard.DeploymentFailed; failed != told[env] {
				old := d.At == nil || !d.At.After(n.started)
				n.note(ctx, env, d, !read && (known || old))
			}
		}
	}
}

// startOver makes quiet again a repository no longer followed, or of a forge
// disconnected or starting over, and returns the forges that answered.
func (n *deploymentNotify) startOver(snap dashboard.Snapshot) map[dashboard.Forge]bool {
	connected, answering := map[dashboard.Forge]bool{}, map[dashboard.Forge]bool{}
	// A forge missing an installation says nothing about what it doesn't list.
	partly := map[dashboard.Forge]bool{}
	for _, f := range snap.Forges {
		connected[f.Forge] = !f.Starting
		answering[f.Forge] = f.Reachable && !f.Starting
		partly[f.Forge] = len(f.FailedInstallations) > 0
	}
	listed := map[ownRepo]bool{}
	for _, r := range snap.Repos {
		listed[ownRepo{r.Forge, r.FullName}] = true
	}
	for _, r := range snap.MainBranches {
		listed[ownRepo{r.Forge, r.FullName}] = true
	}
	for r := range n.read {
		if !connected[r.forge] || (answering[r.forge] && !partly[r.forge] && !listed[r]) {
			n.read[r] = false
		}
	}

	return answering
}

// note records env's newest finished deployment and notifies of a new failure.
// It is claimed even when nothing is sent, so that restoring a hidden one or
// turning the switch on later tells nothing old.
func (n *deploymentNotify) note(ctx context.Context, env settings.FailedDeploymentTold,
	d dashboard.MainBranchDeployment, silent bool,
) {
	if d.State != dashboard.DeploymentFailed {
		if err := n.store.ForgetFailedDeployment(ctx, env); err != nil {
			slog.WarnContext(ctx, "forgetting a told deployment failed", "repo", env.Repo, "error", err)
		}

		return
	}
	fresh, err := n.store.ClaimFailedDeployment(ctx, env)
	if err != nil {
		slog.WarnContext(ctx, "claiming a deployment notice failed", "repo", env.Repo, "error", err)

		return
	}
	if !fresh || silent || n.quiet(ctx, env, d) {
		return
	}
	sendCtx, cancel := context.WithTimeout(ctx, ownPRSendLimit)
	defer cancel()
	n.notifier.DeploymentFailed(sendCtx, dashboard.Forge(env.Forge), env.Repo, env.Environment)
}

// quiet reports whether the owner keeps the failure off the board: hidden, or
// on a repository ignored for pull requests. A read that fails leaves the
// notice to be sent.
func (n *deploymentNotify) quiet(ctx context.Context, env settings.FailedDeploymentTold, d dashboard.MainBranchDeployment) bool {
	ignored, err := n.store.IgnoredRepos(ctx)
	if err != nil {
		slog.WarnContext(ctx, "reading ignored repositories failed", "error", err)
	}
	if ignored[settings.WebhookDeliveryKey(env.Forge, env.Repo)].PRs {
		return true
	}
	hidden, err := n.store.HiddenNeedsYou(ctx, time.Now())
	if err != nil {
		slog.WarnContext(ctx, "reading hidden deployments failed", "error", err)
	}
	_, ok := hidden[settings.HiddenItem{
		Kind: settings.HiddenFailedDeployment, Forge: env.Forge, FullName: env.Repo, ID: d.FailureID(),
	}]

	return ok
}
