package main

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type approvalPushes struct {
	off bool

	mu   sync.Mutex
	sent []dashboard.ApprovalNotice
}

func (p *approvalPushes) WantsApprovals(context.Context) bool { return !p.off }

func (p *approvalPushes) ApprovalNeeded(_ context.Context, n dashboard.ApprovalNotice) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.sent = append(p.sent, n)
}

type approvalReads struct {
	wait       dashboard.ReviewWait
	number     int
	headOwner  string
	headBranch string

	mu    sync.Mutex
	reads int
}

func (r *approvalReads) ReviewWait(context.Context, string, string, int64) (dashboard.ReviewWait, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.reads++

	return r.wait, nil
}

func (r *approvalReads) PullRequestForHead(context.Context, string, string, string, string, string) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.reads++

	return r.number, nil
}

func (r *approvalReads) RunHead(context.Context, string, string, int64) (string, string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.reads++

	return r.headOwner, r.headBranch, nil
}

func approvable() dashboard.ReviewWait {
	return dashboard.ReviewWait{Environments: []dashboard.ReviewEnvironment{{ID: 1, CanApprove: true, Reviewer: true}}}
}

// tell hands every signal to n and waits for what they set off.
func tell(t *testing.T, reads *approvalReads, pushes *approvalPushes, signals ...dashboard.ApprovalSignal) []dashboard.ApprovalNotice {
	t.Helper()
	n := newApprovalNotify(newScheduledStore(t), pushes,
		func(context.Context, dashboard.Forge) (dashboard.ApprovalReader, bool) { return reads, true })
	for _, s := range signals {
		n.handle(t.Context(), s)
	}

	return pushes.sent
}

func approvalSignal(state dashboard.ApprovalState) dashboard.ApprovalSignal {
	return dashboard.ApprovalSignal{
		Forge: dashboard.ForgeGitHub, Repo: "octo-demo/widgets", State: state, RunID: 9,
		HeadSHA: "0123456789", HeadBranch: "feature", DefaultBranch: "main",
	}
}

func TestApprovalNotify_AHeldRunIsToldOncePerCommit(t *testing.T) {
	t.Parallel()
	held := approvalSignal(dashboard.ApprovalRunHeld)
	held.PullRequest = 4
	other := held
	other.RunID = 10
	reads := &approvalReads{}

	got := tell(t, reads, &approvalPushes{}, held, other, held)

	require.Len(t, got, 1)
	assert.Equal(t, dashboard.ApprovalNotice{Forge: dashboard.ForgeGitHub, Repo: "octo-demo/widgets", PullRequest: 4, Branch: "feature"}, got[0])
	assert.Zero(t, reads.reads, "the delivery said it all")
}

func TestApprovalNotify_AForksHeldRunIsAskedItsPullRequest(t *testing.T) {
	t.Parallel()
	held := approvalSignal(dashboard.ApprovalRunHeld)
	held.HeadOwner = "someone"

	got := tell(t, &approvalReads{number: 5}, &approvalPushes{}, held)

	require.Len(t, got, 1)
	assert.Equal(t, 5, got[0].PullRequest)
}

func TestApprovalNotify_AForksBranchIsNotNamedAsOurs(t *testing.T) {
	t.Parallel()
	held := approvalSignal(dashboard.ApprovalRunHeld)
	held.HeadOwner, held.HeadBranch = "someone", "main"

	got := tell(t, &approvalReads{}, &approvalPushes{}, held)

	require.Len(t, got, 1)
	assert.Empty(t, got[0].Branch)
}

func TestApprovalNotify_ADeploymentIsToldOnceUntilItsRunEnds(t *testing.T) {
	t.Parallel()
	waiting := approvalSignal(dashboard.ApprovalRunWaiting)
	waiting.HeadBranch = "main"
	waiting.HeadOwner = "octo-demo"

	got := tell(t, &approvalReads{wait: approvable()}, &approvalPushes{},
		waiting, waiting, approvalSignal(dashboard.ApprovalRunEnded), waiting)

	require.Len(t, got, 2)
	assert.Equal(t, dashboard.ApprovalNotice{Forge: dashboard.ForgeGitHub, Repo: "octo-demo/widgets", Branch: "main", Deployment: true}, got[0])
}

func TestApprovalNotify_WhoseDeploymentItIs(t *testing.T) {
	t.Parallel()
	env := func(reviewer bool, blocked dashboard.ApproveBlock) dashboard.ReviewWait {
		return dashboard.ReviewWait{Environments: []dashboard.ReviewEnvironment{{
			ID: 1, Reviewer: reviewer, Blocked: blocked, CanApprove: reviewer && blocked == "",
		}}}
	}
	for name, tc := range map[string]struct {
		wait dashboard.ReviewWait
		told int
	}{
		"a wait timer":                 {dashboard.ReviewWait{}, 0},
		"the linked account can":       {env(true, ""), 1},
		"the linked account can't say": {env(false, dashboard.ApproveNoLinkedAccount), 0},
		"someone else's":               {env(false, dashboard.ApproveNotReviewer), 0},
		// They're still asked to review, on the forge.
		"a reviewer the app can't act for": {env(true, dashboard.ApproveMissingPermission), 1},
	} {
		got := tell(t, &approvalReads{wait: tc.wait}, &approvalPushes{}, approvalSignal(dashboard.ApprovalRunWaiting))

		assert.Len(t, got, tc.told, name)
	}
}

func TestApprovalNotify_TheSwitchOffAsksTheForgeNothing(t *testing.T) {
	t.Parallel()
	reads := &approvalReads{wait: approvable()}

	got := tell(t, reads, &approvalPushes{off: true}, approvalSignal(dashboard.ApprovalRunWaiting))

	assert.Empty(t, got)
	assert.Zero(t, reads.reads)
}

func TestApprovalNotify_ARepositoryIgnoredForPullRequestsIsQuiet(t *testing.T) {
	t.Parallel()
	store := newScheduledStore(t)
	require.NoError(t, store.IgnoreRepo(t.Context(), "github", "octo-demo/widgets", true, false))
	pushes := &approvalPushes{}
	n := newApprovalNotify(store, pushes, nil)
	held := approvalSignal(dashboard.ApprovalRunHeld)
	held.PullRequest = 4

	n.handle(t.Context(), held)

	assert.Empty(t, pushes.sent)
}

func TestApprovalNotify_RecordApprovalDoesNotBlockTheDelivery(t *testing.T) {
	t.Parallel()
	pushes := &approvalPushes{}
	n := newApprovalNotify(newScheduledStore(t), pushes, nil)
	held := approvalSignal(dashboard.ApprovalRunHeld)
	held.PullRequest = 4

	n.RecordApproval(t.Context(), held)

	require.Eventually(t, func() bool {
		pushes.mu.Lock()
		defer pushes.mu.Unlock()

		return len(pushes.sent) == 1
	}, time.Second, time.Millisecond)
}

// A restart, or a redeploy, must not tell a wait again.
func TestApprovalNotify_TellsOncePerWaitAcrossRestarts(t *testing.T) {
	t.Parallel()
	store := newScheduledStore(t)
	reads := &approvalReads{wait: approvable()}
	reader := func(context.Context, dashboard.Forge) (dashboard.ApprovalReader, bool) { return reads, true }
	pushes := &approvalPushes{}
	held := approvalSignal(dashboard.ApprovalRunHeld)
	held.PullRequest = 4
	waiting := approvalSignal(dashboard.ApprovalRunWaiting)
	waiting.PullRequest = 4

	for range 2 {
		n := newApprovalNotify(store, pushes, reader)
		n.handle(t.Context(), held)
		n.handle(t.Context(), waiting)
	}

	assert.Len(t, pushes.sent, 2)
}

// GitHub's check_run names no head repository, and a fork's pull request is
// not listed on it, so the run is asked whose it is.
func TestApprovalNotify_AWaitingRunOfUnnamedHeadIsAsked(t *testing.T) {
	t.Parallel()
	waiting := approvalSignal(dashboard.ApprovalRunWaiting)
	waiting.HeadBranch = ""

	for name, tc := range map[string]struct {
		owner, branch, want string
	}{
		"a fork's": {"someone", "main", ""},
		"ours":     {"octo-demo", "main", "main"},
		"unknown":  {"", "", ""},
	} {
		reads := &approvalReads{wait: approvable(), headOwner: tc.owner, headBranch: tc.branch}

		got := tell(t, reads, &approvalPushes{}, waiting)

		require.Len(t, got, 1, name)
		assert.Equal(t, tc.want, got[0].Branch, name)
	}
}

func TestApprovalNotify_ADefaultBranchDeploymentOfAnIgnoredRepositoryIsQuiet(t *testing.T) {
	t.Parallel()
	store := newScheduledStore(t)
	require.NoError(t, store.IgnoreRepo(t.Context(), "github", "octo-demo/widgets", true, false))
	pushes := &approvalPushes{}
	reads := &approvalReads{wait: approvable()}
	n := newApprovalNotify(store, pushes, func(context.Context, dashboard.Forge) (dashboard.ApprovalReader, bool) { return reads, true })
	waiting := approvalSignal(dashboard.ApprovalRunWaiting)
	waiting.HeadBranch = "main"

	n.handle(t.Context(), waiting)

	assert.Empty(t, pushes.sent)
}
