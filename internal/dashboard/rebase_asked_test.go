package dashboard_test

import (
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// What the pass says about a rebase it asked Dependabot for (#9370), and what
// turning the Bots page's setting on does about it.

type testClock struct {
	mu sync.Mutex
	at time.Time
}

func (c *testClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.at
}

func (c *testClock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.at = c.at.Add(d)
}

var askedAt = time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)

const rebaseFirst = "alrayyes/a#1: " + dashboard.DependabotRebaseComment

// onBotsPage is a board, refreshed once, with the Bots page's setting on.
func onBotsPage(t *testing.T, prs ...dashboard.PullRequest) (*dashboard.Aggregator, *everyWriter, *testClock) {
	t.Helper()
	src := newEveryWriter(prs...)
	clock := &testClock{at: askedAt}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(clock.now))
	agg.EnableAutoUpdateBranch(&fakeAutoUpdateBranchLister{page: dashboard.PageAutoUpdate{Bots: true}})
	agg.Refresh(t.Context())

	return agg, src, clock
}

func askedTime(t *testing.T, agg *dashboard.Aggregator) *time.Time {
	t.Helper()
	prs := agg.Get().PullRequests
	require.Len(t, prs, 1)

	return prs[0].AutoRebaseRequestedAt
}

func withHead(sha string) func(*dashboard.PullRequest) {
	return func(pr *dashboard.PullRequest) { pr.HeadSHA = sha }
}

func TestAggregator_AutoRebase_MarksThePullRequestWithWhenItAsked(t *testing.T) {
	t.Parallel()

	agg, _, clock := onBotsPage(t, onPage(1, byDependabot, withHead("one")))
	clock.advance(3 * time.Hour)
	agg.Refresh(t.Context())

	got := askedTime(t, agg)
	require.NotNil(t, got)
	assert.Equal(t, askedAt, *got)
}

func TestAggregator_AutoRebase_MarkGoesOnceTheBotPushedOrItIsNotBehind(t *testing.T) {
	t.Parallel()

	for name, change := range map[string]func(*dashboard.PullRequest){
		"a new head": withHead("two"),
		"not behind": func(pr *dashboard.PullRequest) { pr.Behind = false },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			agg, src, _ := onBotsPage(t, onPage(1, byDependabot, withHead("one")))

			change(&src.result.PullRequests[0])
			agg.Refresh(t.Context())

			assert.Nil(t, askedTime(t, agg))
		})
	}
}

func TestAggregator_TurnOnBotsPage_ARecentRequestIsWaiting(t *testing.T) {
	t.Parallel()
	agg, src, clock := onBotsPage(t, onPage(1, byDependabot))
	clock.advance(59 * time.Minute)

	got := agg.TurnOnBotsPage(t.Context())
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.PageTurnOn{Waiting: 1}, got)
	assert.Equal(t, []string{rebaseFirst}, src.comments())
}

func TestAggregator_TurnOnBotsPage_AsksOnceMoreAfterAnHour(t *testing.T) {
	t.Parallel()
	agg, src, clock := onBotsPage(t, onPage(1, byDependabot, withHead("one")))
	clock.advance(time.Hour)
	// A refresh alone never asks again, however old the request is.
	agg.Refresh(t.Context())
	require.Len(t, src.comments(), 1)

	got := agg.TurnOnBotsPage(t.Context())

	assert.Equal(t, dashboard.PageTurnOn{Asked: 1}, got)
	require.Eventually(t, func() bool { return len(src.comments()) == 2 }, time.Second, 5*time.Millisecond)
	require.Eventually(t, func() bool {
		at := agg.Get().PullRequests[0].AutoRebaseRequestedAt

		return at != nil && at.Equal(askedAt.Add(time.Hour))
	}, time.Second, 5*time.Millisecond)
	for range 3 {
		agg.Refresh(t.Context())
	}
	assert.Equal(t, dashboard.PageTurnOn{Waiting: 1}, agg.TurnOnBotsPage(t.Context()))
	agg.Refresh(t.Context())
	assert.Equal(t, []string{rebaseFirst, rebaseFirst}, src.comments())
}

func TestAggregator_TurnOnBotsPage_AFailedSecondRequestIsNotRetriedByARefresh(t *testing.T) {
	t.Parallel()
	agg, src, clock := onBotsPage(t, onPage(1, byDependabot))
	clock.advance(time.Hour)
	src.commentErr = errors.New("rate limited")

	agg.TurnOnBotsPage(t.Context())
	require.Eventually(t, func() bool { return len(src.comments()) == 2 }, time.Second, 5*time.Millisecond)
	for range 3 {
		agg.Refresh(t.Context())
	}

	assert.Len(t, src.comments(), 2)
	got := askedTime(t, agg)
	require.NotNil(t, got)
	assert.Equal(t, askedAt, *got, "the request that did go out")
}

func TestAggregator_TurnOnBotsPage_CountsEveryBehindBotPullRequest(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		prs  []dashboard.PullRequest
		want dashboard.PageTurnOn
	}{
		"nothing behind": {prs: []dashboard.PullRequest{onPage(1, byDependabot, func(pr *dashboard.PullRequest) { pr.Behind = false })}},
		"a person's pull request is not the page's": {prs: []dashboard.PullRequest{onPage(1)}},
		"a draft":                 {prs: []dashboard.PullRequest{onPage(1, byDependabot, asDraft)}},
		"a Renovate one to label": {prs: []dashboard.PullRequest{onPage(1, byRenovate)}, want: dashboard.PageTurnOn{Asked: 1}},
		"a Renovate one already labelled": {
			prs:  []dashboard.PullRequest{onPage(1, byRenovate, func(pr *dashboard.PullRequest) { pr.Labels = []dashboard.Label{{Name: "rebase"}} })},
			want: dashboard.PageTurnOn{Waiting: 1},
		},
		"a Renovate one with its box ticked": {
			prs:  []dashboard.PullRequest{onPage(1, byRenovate, func(pr *dashboard.PullRequest) { pr.RenovateRebaseRequested = true })},
			want: dashboard.PageTurnOn{Waiting: 1},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := newEveryWriter(tc.prs...)
			lister := &fakeAutoUpdateBranchLister{}
			agg := refreshWith(t, src, lister)
			lister.page = dashboard.PageAutoUpdate{Bots: true}

			assert.Equal(t, tc.want, agg.TurnOnBotsPage(t.Context()))
		})
	}
}

func TestAggregator_AutoRebase_ARebaseAPersonAskedForIsNotAskedForAgain(t *testing.T) {
	t.Parallel()
	src := newEveryWriter(onPage(1, byDependabot))
	lister := &fakeAutoUpdateBranchLister{}
	agg := refreshWith(t, src, lister)
	agg.RecordBotRequest(dashboard.ForgeGitHub, "alrayyes/a", 1, dashboard.BotDependabot, dashboard.BotRebase)
	lister.page = dashboard.PageAutoUpdate{Bots: true}

	got := agg.TurnOnBotsPage(t.Context())
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.PageTurnOn{Waiting: 1}, got)
	assert.Empty(t, src.comments())
}

func TestAggregator_TurnOnBotsPage_APersonsPendingRequestIsWaiting(t *testing.T) {
	t.Parallel()
	agg, src, clock := onBotsPage(t, onPage(1, byDependabot, withHead("one")))
	clock.advance(2 * time.Hour)
	agg.RecordBotRequest(dashboard.ForgeGitHub, "alrayyes/a", 1, dashboard.BotDependabot, dashboard.BotRebase)
	// Dependabot pushed, so the request is rebasing and still pending.
	src.result.PullRequests[0].HeadSHA = "two"
	agg.Refresh(t.Context())

	got := agg.TurnOnBotsPage(t.Context())
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.PageTurnOn{Waiting: 1}, got)
	assert.Len(t, src.comments(), 1)
}

func TestAggregator_AutoRebase_APersonsExpiredRequestCountsAsAsked(t *testing.T) {
	t.Parallel()
	src := newEveryWriter(onPage(1, byDependabot))
	clock := &testClock{at: askedAt}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(clock.now))
	lister := &fakeAutoUpdateBranchLister{}
	agg.EnableAutoUpdateBranch(lister)
	agg.Refresh(t.Context())
	agg.RecordBotRequest(dashboard.ForgeGitHub, "alrayyes/a", 1, dashboard.BotDependabot, dashboard.BotRebase)
	lister.page = dashboard.PageAutoUpdate{Bots: true}

	// Expired after ten minutes, then dropped from the row altogether.
	for _, wait := range []time.Duration{11 * time.Minute, 2 * time.Hour} {
		clock.advance(wait)
		agg.Refresh(t.Context())
		agg.Refresh(t.Context())
	}

	assert.Empty(t, src.comments())
	assert.Nil(t, askedTime(t, agg), "the pass asked for nothing")
	assert.Equal(t, dashboard.PageTurnOn{Asked: 1}, agg.TurnOnBotsPage(t.Context()))
	require.Eventually(t, func() bool { return len(src.comments()) == 1 }, time.Second, 5*time.Millisecond)
}

func TestAggregator_TurnOnBotsPage_AsksAgainAtOnceAfterAPushLeftItBehind(t *testing.T) {
	t.Parallel()
	agg, src, clock := onBotsPage(t, onPage(1, byDependabot, withHead("one")))
	clock.advance(time.Minute)
	src.result.PullRequests[0].HeadSHA = "two"
	agg.Refresh(t.Context())
	require.Len(t, src.comments(), 1, "a refresh never asks twice")

	got := agg.TurnOnBotsPage(t.Context())

	assert.Equal(t, dashboard.PageTurnOn{Asked: 1}, got)
	require.Eventually(t, func() bool {
		at := agg.Get().PullRequests[0].AutoRebaseRequestedAt

		return at != nil && at.Equal(askedAt.Add(time.Minute))
	}, time.Second, 5*time.Millisecond)
	assert.Equal(t, []string{rebaseFirst, rebaseFirst}, src.comments())
}

func TestAggregator_TurnOnBotsPage_ARecreateThePassSentIsWaiting(t *testing.T) {
	t.Parallel()
	agg, src, _ := onBotsPage(t, onPage(1, byDependabot, withHead("one")))
	src.result.PullRequests[0].HeadSHA = "two"
	src.result.PullRequests[0].CI = dashboard.CIFailure
	agg.Refresh(t.Context())
	require.Len(t, src.comments(), 2)

	got := agg.TurnOnBotsPage(t.Context())
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.PageTurnOn{Waiting: 1}, got)
	assert.Len(t, src.comments(), 2)
	assert.Nil(t, askedTime(t, agg), "a recreate is not a rebase request")
}
