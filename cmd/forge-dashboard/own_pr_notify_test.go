package main

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type ownPRSpy struct{ got []string }

func (s *ownPRSpy) OwnPullRequest(_ context.Context, _ dashboard.Forge, repo string, number int, kind push.OwnPullRequestKind) {
	s.got = append(s.got, fmt.Sprintf("%s#%d %s", repo, number, kind))
}

// take is what has been sent since the last take.
func (s *ownPRSpy) take() []string {
	got := s.got
	s.got = nil

	return got
}

func mine(number int, change ...func(*dashboard.PullRequest)) dashboard.PullRequest {
	pr := dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "demo-lab/portal", Number: number, Author: "Sam",
		CI: dashboard.CISuccess, MergeStatus: dashboard.MergeMergeable,
		Review: &dashboard.ReviewState{Decision: dashboard.ReviewNone},
	}
	for _, c := range change {
		c(&pr)
	}

	return pr
}

func failing(pr *dashboard.PullRequest)     { pr.CI = dashboard.CIFailure }
func running(pr *dashboard.PullRequest)     { pr.CI = dashboard.CIPending }
func conflicting(pr *dashboard.PullRequest) { pr.MergeStatus = dashboard.MergeConflicting }
func checking(pr *dashboard.PullRequest)    { pr.MergeStatus = dashboard.MergeChecking }
func changesAsked(pr *dashboard.PullRequest) {
	pr.Review = &dashboard.ReviewState{Decision: dashboard.ReviewChangesRequested}
}
func reviewUnknown(pr *dashboard.PullRequest) { pr.Review = nil }

func inQueue(pr *dashboard.PullRequest) {
	pr.MergeQueuePlace = &dashboard.MergeQueuePlace{State: dashboard.MergeQueueQueued, Position: 2}
}

func dequeued(pr *dashboard.PullRequest) {
	pr.MergeQueuePlace = &dashboard.MergeQueuePlace{State: dashboard.MergeQueueDropped, Reason: dashboard.MergeQueueConflict}
}

func board(prs ...dashboard.PullRequest) dashboard.Snapshot {
	return dashboard.Snapshot{
		Forges:       []dashboard.ForgeHealth{{Forge: dashboard.ForgeGitHub, Reachable: true}},
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "demo-lab/portal"}},
		PullRequests: prs,
	}
}

func signedInAsSam(context.Context, dashboard.Forge) string { return "sam" }

// ownPRWatch is a watch that has read a board with one healthy pull request.
func ownPRWatch(t *testing.T) (*settings.Store, *ownPRSpy, *ownPRNotify) {
	t.Helper()
	store := newScheduledStore(t)
	spy := &ownPRSpy{}
	watch := newOwnPRNotify(store, spy, signedInAsSam)
	watch.handle(t.Context(), board(mine(1)))
	require.Empty(t, spy.take())

	return store, spy, watch
}

func TestOwnPRNotify_TellsEachKindOnce(t *testing.T) {
	t.Parallel()
	_, spy, watch := ownPRWatch(t)

	watch.handle(t.Context(), board(mine(1, failing, conflicting, changesAsked)))
	assert.ElementsMatch(t, []string{
		"demo-lab/portal#1 own-changes", "demo-lab/portal#1 own-checks", "demo-lab/portal#1 own-conflict",
	}, spy.take())

	watch.handle(t.Context(), board(mine(1, failing, conflicting, changesAsked)))
	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_ADropFromTheMergeQueueIsToldOncePerDrop(t *testing.T) {
	t.Parallel()
	_, spy, watch := ownPRWatch(t)

	watch.handle(t.Context(), board(mine(1, inQueue)))
	assert.Empty(t, spy.take(), "joining or moving in the queue is no news")

	watch.handle(t.Context(), board(mine(1, dequeued)))
	watch.handle(t.Context(), board(mine(1, dequeued)))
	assert.Equal(t, []string{"demo-lab/portal#1 own-dequeued"}, spy.take())

	watch.handle(t.Context(), board(mine(1, inQueue)))
	watch.handle(t.Context(), board(mine(1, dequeued)))
	assert.Equal(t, []string{"demo-lab/portal#1 own-dequeued"}, spy.take())
}

func TestOwnPRNotify_WhatIsOpenAtTheFirstReadIsQuiet(t *testing.T) {
	t.Parallel()
	spy := &ownPRSpy{}
	watch := newOwnPRNotify(newScheduledStore(t), spy, signedInAsSam)

	watch.handle(t.Context(), board(mine(1, failing)))
	watch.handle(t.Context(), board(mine(1, failing)))

	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_WhatTheFirstReadCouldNotAnswerIsQuietToo(t *testing.T) {
	t.Parallel()
	spy := &ownPRSpy{}
	watch := newOwnPRNotify(newScheduledStore(t), spy, signedInAsSam)
	unread := func(pr *dashboard.PullRequest) { pr.CI = dashboard.CINone }

	watch.handle(t.Context(), board(mine(1, unread, checking, reviewUnknown)))
	watch.handle(t.Context(), board(mine(1, failing, conflicting, changesAsked)))

	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_ChecksStillRunningAtTheFirstReadAreNewsWhenTheyFail(t *testing.T) {
	t.Parallel()
	spy := &ownPRSpy{}
	watch := newOwnPRNotify(newScheduledStore(t), spy, signedInAsSam)

	watch.handle(t.Context(), board(mine(1, running)))
	watch.handle(t.Context(), board(mine(1, failing)))

	assert.Equal(t, []string{"demo-lab/portal#1 own-checks"}, spy.take())
}

// A list that fails is published as a listed repository with no rows, so this
// goes through the aggregator, which is what knows the difference.
func TestOwnPRNotify_AFailedListIsNotTheFirstRead(t *testing.T) {
	t.Parallel()
	spy := &ownPRSpy{}
	watch := newOwnPRNotify(newScheduledStore(t), spy, signedInAsSam)
	source := &failingListSource{}
	agg := dashboard.NewAggregator([]dashboard.Source{source},
		dashboard.WithSnapshotObserver(watch.Observe))

	source.failed = true
	agg.Refresh(t.Context())
	watch.handle(t.Context(), <-watch.boards)
	source.failed = false
	agg.Refresh(t.Context())
	watch.handle(t.Context(), <-watch.boards)

	assert.Empty(t, spy.take())
}

type failingListSource struct{ failed bool }

func (s *failingListSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *failingListSource) Fetch(context.Context) dashboard.Result {
	snap := board(mine(1, failing))
	res := dashboard.Result{Health: snap.Forges[0], Repos: snap.Repos, PullRequests: snap.PullRequests}
	if s.failed {
		res.PullRequests = nil
		res.FailedRepos = []dashboard.FailedRepo{{FullName: "demo-lab/portal", PullRequests: true}}
	}

	return res
}

func unconfirmed(pr *dashboard.PullRequest) {
	pr.MergeStatus = dashboard.MergeConflicting
	pr.ConflictConfirmed = new(bool)
}

func TestOwnPRNotify_AnUnconfirmedConflictIsNeitherNewsNorRecovery(t *testing.T) {
	t.Parallel()
	_, spy, watch := ownPRWatch(t)

	watch.handle(t.Context(), board(mine(1, unconfirmed)))
	assert.Empty(t, spy.take())

	watch.handle(t.Context(), board(mine(1, conflicting)))
	assert.Equal(t, []string{"demo-lab/portal#1 own-conflict"}, spy.take())

	watch.handle(t.Context(), board(mine(1, unconfirmed)))
	watch.handle(t.Context(), board(mine(1, conflicting)))
	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_AConflictAfterABehindFirstReadIsNews(t *testing.T) {
	t.Parallel()
	spy := &ownPRSpy{}
	watch := newOwnPRNotify(newScheduledStore(t), spy, signedInAsSam)
	behind := func(pr *dashboard.PullRequest) {
		pr.MergeStatus, pr.Behind, pr.ForgeSaysBehind = dashboard.MergeUnknown, true, true
	}

	watch.handle(t.Context(), board(mine(1, behind)))
	watch.handle(t.Context(), board(mine(1, conflicting)))

	assert.Equal(t, []string{"demo-lab/portal#1 own-conflict"}, spy.take())
}

// Saving another Forgejo address empties the told table and rebuilds the
// board, which starts over on saved rows.
func TestOwnPRNotify_AnotherInstanceStartsQuiet(t *testing.T) {
	t.Parallel()
	store, spy, watch := ownPRWatch(t)
	watch.handle(t.Context(), board(mine(1, failing)))
	spy.take()
	starting := board()
	starting.Forges[0] = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Starting: true}

	require.NoError(t, store.ForgetOwnPullRequest(t.Context(), settings.OwnPullRequestTold{
		Forge: "github", Repo: "demo-lab/portal", Number: 1, Kind: string(push.OwnChecksFailed),
	}))
	watch.handle(t.Context(), starting)
	watch.handle(t.Context(), board(mine(1, failing)))

	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_WhatTheStoreForgotCanBeToldAgain(t *testing.T) {
	t.Parallel()
	store, spy, watch := ownPRWatch(t)
	watch.handle(t.Context(), board(mine(1, failing)))
	spy.take()

	require.NoError(t, store.ForgetOwnPullRequest(t.Context(), settings.OwnPullRequestTold{
		Forge: "github", Repo: "demo-lab/portal", Number: 1, Kind: string(push.OwnChecksFailed),
	}))
	watch.handle(t.Context(), board(mine(1, failing)))

	assert.Equal(t, []string{"demo-lab/portal#1 own-checks"}, spy.take())
}

func TestOwnPRNotify_SavedRowsAreNotTheFirstRead(t *testing.T) {
	t.Parallel()
	spy := &ownPRSpy{}
	watch := newOwnPRNotify(newScheduledStore(t), spy, signedInAsSam)
	saved := board(mine(1))
	saved.Forges[0] = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Starting: true}

	watch.handle(t.Context(), saved)
	watch.handle(t.Context(), board(mine(1, failing)))

	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_AnUnknownLoginReadsNothing(t *testing.T) {
	t.Parallel()
	login := ""
	spy := &ownPRSpy{}
	watch := newOwnPRNotify(newScheduledStore(t), spy,
		func(context.Context, dashboard.Forge) string { return login })

	watch.handle(t.Context(), board(mine(1, failing)))
	login = "sam"
	watch.handle(t.Context(), board(mine(1, failing)))

	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_AnUnsureReadIsNoRecovery(t *testing.T) {
	t.Parallel()
	_, spy, watch := ownPRWatch(t)
	watch.handle(t.Context(), board(mine(1, failing, conflicting, changesAsked)))
	spy.take()

	watch.handle(t.Context(), board(mine(1, running, checking, reviewUnknown)))
	watch.handle(t.Context(), board(mine(1, failing, conflicting, changesAsked)))

	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_TellsAgainAfterItRecovered(t *testing.T) {
	t.Parallel()
	_, spy, watch := ownPRWatch(t)
	watch.handle(t.Context(), board(mine(1, failing)))
	spy.take()

	watch.handle(t.Context(), board(mine(1)))
	watch.handle(t.Context(), board(mine(1, failing)))

	assert.Equal(t, []string{"demo-lab/portal#1 own-checks"}, spy.take())
}

func TestOwnPRNotify_RemembersAcrossRestarts(t *testing.T) {
	t.Parallel()
	store, spy, watch := ownPRWatch(t)
	watch.handle(t.Context(), board(mine(1, failing)))
	spy.take()

	restarted := newOwnPRNotify(store, spy, signedInAsSam)
	restarted.handle(t.Context(), board(mine(1, running)))
	restarted.handle(t.Context(), board(mine(1, failing)))

	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_LeavesOutWhatIsNotMineToHear(t *testing.T) {
	t.Parallel()
	_, spy, watch := ownPRWatch(t)

	watch.handle(t.Context(), board(
		mine(2, failing, func(pr *dashboard.PullRequest) { pr.Author = "alex" }),
		mine(3, failing, func(pr *dashboard.PullRequest) { pr.Draft = true }),
		mine(4, failing, func(pr *dashboard.PullRequest) { pr.HeadBranch = "renovate/left-pad" }),
	))

	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_ADraftMarkedReadyIsTold(t *testing.T) {
	t.Parallel()
	_, spy, watch := ownPRWatch(t)
	watch.handle(t.Context(), board(mine(1, failing, func(pr *dashboard.PullRequest) { pr.Draft = true })))

	watch.handle(t.Context(), board(mine(1, failing)))

	assert.Equal(t, []string{"demo-lab/portal#1 own-checks"}, spy.take())
}

func TestOwnPRNotify_AHiddenPullRequestStaysSilentAlsoOnceRestored(t *testing.T) {
	t.Parallel()
	store, spy, watch := ownPRWatch(t)
	require.NoError(t, store.HidePullRequest(t.Context(), "github", "demo-lab/portal", 1, time.Time{}))

	watch.handle(t.Context(), board(mine(1, failing)))
	require.NoError(t, store.UnhidePullRequest(t.Context(), "github", "demo-lab/portal", 1))
	watch.handle(t.Context(), board(mine(1, failing)))

	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_AnIgnoredRepositoryStaysSilent(t *testing.T) {
	t.Parallel()
	store, spy, watch := ownPRWatch(t)
	require.NoError(t, store.IgnoreRepo(t.Context(), "github", "demo-lab/portal", true, false))

	watch.handle(t.Context(), board(mine(1, failing)))

	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_ARepositoryFollowedAgainStartsQuiet(t *testing.T) {
	t.Parallel()
	_, spy, watch := ownPRWatch(t)
	empty := board()
	empty.Repos = nil

	watch.handle(t.Context(), empty)
	watch.handle(t.Context(), board(mine(2, failing)))

	assert.Empty(t, spy.take())
}

func TestOwnPRNotify_ObserveNeverBlocksAndKeepsTheNewest(t *testing.T) {
	t.Parallel()
	_, spy, watch := ownPRWatch(t)

	watch.Observe(board(mine(1)))
	watch.Observe(board(mine(1, failing)))
	watch.handle(t.Context(), <-watch.boards)

	assert.Equal(t, []string{"demo-lab/portal#1 own-checks"}, spy.take())
}
