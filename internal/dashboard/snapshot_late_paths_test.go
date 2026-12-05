package dashboard_test

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Characterisation test for #5243: everything applying a late read does to the
// snapshot today.

// hookedCtxSource is a ctxSource that can upgrade a webhook.
type hookedCtxSource struct {
	*ctxSource

	upgraded chan string
}

func (s *hookedCtxSource) UpgradeWebhook(_ context.Context, owner, name, _, _ string) (bool, error) {
	s.upgraded <- owner + "/" + name

	return false, nil
}

func lateStackResult(title string, graphQLLeft int, resetsAt time.Time) dashboard.Result {
	forge := dashboard.ForgeForgejo
	updated := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	pr := func(number int, base, head string, age time.Duration) dashboard.PullRequest {
		return dashboard.PullRequest{
			Forge: forge, Repo: "o/r", Number: number, Title: title, Behind: true,
			BaseBranch: base, HeadBranch: head, UpdatedAt: updated.Add(-age),
		}
	}

	return dashboard.Result{
		Health: dashboard.ForgeHealth{
			Forge: forge, Reachable: true,
			RateLimitGraphQL: &dashboard.RateLimit{Limit: 5000, Remaining: graphQLLeft, ResetsAt: resetsAt},
		},
		// The bottom of the stack is the older one, so recency reorders them.
		PullRequests: []dashboard.PullRequest{pr(11, "main", "one", time.Hour), pr(12, "one", "two", 0)},
		Issues: []dashboard.Issue{
			{Forge: forge, Repo: "o/r", Number: 21, Title: title, UpdatedAt: updated.Add(-time.Hour)},
			{Forge: forge, Repo: "o/r", Number: 22, Title: title, UpdatedAt: updated},
		},
		Repos:        []dashboard.Repo{{Forge: forge, FullName: "o/r", HasWebhook: true}},
		MainBranches: []dashboard.MainBranch{{Forge: forge, FullName: "o/r"}},
	}
}

// listedSource answers a fetch with first until slow, then as a ctxSource does.
type listedSource struct {
	*hookedCtxSource

	first dashboard.Result
}

func (s *listedSource) Fetch(ctx context.Context) dashboard.Result {
	if !s.slow.Load() {
		return s.first
	}

	return s.hookedCtxSource.Fetch(ctx)
}

// Not t.Parallel(): it captures the global logger.
func TestAggregator_EverythingALateReadDoesToTheSnapshot(t *testing.T) {
	logs := withCapturedLogs(t)
	timers := newFakeTimers()
	// Already past, so a spent budget doesn't hold the next refresh back.
	resetsAt := timers.Now().Add(-time.Hour)
	src := &listedSource{
		hookedCtxSource: &hookedCtxSource{ctxSource: newCtxSource(), upgraded: make(chan string, 4)},
		first:           lateStackResult("old", 4000, resetsAt),
	}
	f := lateFixture{src: src.ctxSource, timers: timers}
	f.agg = dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithClock(timers.Now),
		dashboard.WithFetchDeadline(lateScheduledDeadline, timers.After),
		dashboard.WithUserFetchDeadline(lateUserDeadline))
	f.agg.Refresh(t.Context())
	src.slow.Store(true)
	f.giveUp(t, func() { f.agg.Refresh(t.Context()) })
	// All three are asked for after the late read began, so it can't answer them.
	f.agg.RecordBotRequest(dashboard.ForgeForgejo, "o/r", 11, dashboard.BotDependabot, dashboard.BotRebase)
	f.agg.RecordUpdateRequest(dashboard.ForgeForgejo, "o/r", 12)
	f.agg.SetRenovateRebaseBox(dashboard.ForgeForgejo, "o/r", 12, true)
	pending := f.agg.Get()
	f.agg.EnableWebhookUpgrade(t.Context(), fakeCreds{}, "https://dash.example", dashboard.NewWebhookUpgrades(0))
	changes, unsubscribe := f.agg.Subscribe()
	defer unsubscribe()
	for len(changes) > 0 {
		<-changes
	}
	late := lateStackResult("new", 0, resetsAt)
	began := time.Now().UTC()

	src.answer <- late

	<-changes
	got := f.agg.Get()
	assert.False(t, got.GeneratedAt.Before(began), "GeneratedAt advances")

	want := lateStackResult("new", 0, resetsAt)
	top, bottom := want.PullRequests[1], want.PullRequests[0]
	for _, pr := range []*dashboard.PullRequest{&top, &bottom} {
		pr.ClosesIssues, pr.MentionsIssues, pr.RefsIssues = []dashboard.IssueRef{}, []dashboard.IssueRef{}, []dashboard.IssueRef{}
		pr.StackChildren = []int{}
	}
	shape := dashboard.StackPosition{Size: 2, ID: "forgejo:o/r#11", Members: []int{11, 12}, State: dashboard.CINone, Checks: &dashboard.CheckCounts{}}
	bottom.Stack = &shape
	bottom.Stack.Position = 1
	bottom.StackChildren = []int{12}
	topShape := shape
	top.Stack = &topShape
	top.Stack.Position = 2
	top.StackedOn = &dashboard.StackRef{Number: 11}
	require.Len(t, pending.PullRequests, 2)
	for _, pr := range pending.PullRequests {
		switch pr.Number {
		case 11:
			require.NotNil(t, pr.BotRequest)
			bottom.BotRequest = pr.BotRequest
		case 12:
			require.NotNil(t, pr.UpdateRequest)
			top.UpdateRequest = pr.UpdateRequest
		}
	}
	top.RenovateRebaseRequested = true
	assert.Equal(t, dashboard.Snapshot{
		Forges:       []dashboard.ForgeHealth{want.Health},
		PullRequests: []dashboard.PullRequest{top, bottom},
		Issues:       []dashboard.Issue{want.Issues[1], want.Issues[0]},
		Repos:        want.Repos,
		MainBranches: want.MainBranches,
		GeneratedAt:  got.GeneratedAt,
	}, got)

	assert.Contains(t, logs.String(), "rate limit exhausted")
	assert.Contains(t, logs.String(), "kind=graphql")
	select {
	case repo := <-src.upgraded:
		assert.Equal(t, "o/r", repo)
	case <-time.After(10 * time.Second):
		t.Fatal("no webhook upgrade followed the late read")
	}
	f.agg.WaitWebhookUpgrade()

	// The late read is now the last good one: a failure carries its time.
	done := f.start(t, func() { f.agg.Refresh(t.Context()) })
	src.answer <- dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, ErrorKind: dashboard.ForgeErrorUnreachable}}
	<-done

	failed := health(f.agg.Get(), dashboard.ForgeForgejo)
	require.NotNil(t, failed.StaleSince)
	assert.Equal(t, got.GeneratedAt, *failed.StaleSince)
}

// rebasedResult is a read of two pull requests at head, behind their base or not.
func rebasedResult(head string, behind bool) dashboard.Result {
	forge := dashboard.ForgeForgejo
	pr := func(number int) dashboard.PullRequest {
		return dashboard.PullRequest{Forge: forge, Repo: "o/r", Number: number, HeadSHA: head, Behind: behind}
	}

	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: forge, Reachable: true},
		PullRequests: []dashboard.PullRequest{pr(11), pr(12)},
		Repos:        []dashboard.Repo{{Forge: forge, FullName: "o/r"}},
	}
}

func TestAggregator_ALateReadMovesTheRequestsMadeBeforeItStarted(t *testing.T) {
	t.Parallel()

	timers := newFakeTimers()
	src := &listedSource{
		hookedCtxSource: &hookedCtxSource{ctxSource: newCtxSource()},
		first:           rebasedResult("old", true),
	}
	f := lateFixture{src: src.ctxSource, timers: timers}
	f.agg = dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithClock(timers.Now),
		dashboard.WithFetchDeadline(lateScheduledDeadline, timers.After),
		dashboard.WithUserFetchDeadline(lateUserDeadline))
	f.agg.Refresh(t.Context())
	f.agg.RecordBotRequest(dashboard.ForgeForgejo, "o/r", 11, dashboard.BotDependabot, dashboard.BotRebase)
	f.agg.RecordUpdateRequest(dashboard.ForgeForgejo, "o/r", 12)
	src.slow.Store(true)
	f.giveUp(t, func() { f.agg.Refresh(t.Context()) })
	require.NotNil(t, pullRequestNumbered(t, f.agg.Get(), 12).UpdateRequest)
	changes, unsubscribe := f.agg.Subscribe()
	defer unsubscribe()
	for len(changes) > 0 {
		<-changes
	}

	src.answer <- rebasedResult("new", false)

	<-changes
	got := f.agg.Get()
	require.NotNil(t, pullRequestNumbered(t, got, 11).BotRequest)
	assert.Equal(t, dashboard.BotRebasing, pullRequestNumbered(t, got, 11).BotRequest.Phase)
	assert.Nil(t, pullRequestNumbered(t, got, 12).UpdateRequest, "the branch is no longer behind")
}

func pullRequestNumbered(t *testing.T, snap dashboard.Snapshot, number int) dashboard.PullRequest {
	t.Helper()

	i := slices.IndexFunc(snap.PullRequests, func(pr dashboard.PullRequest) bool { return pr.Number == number })
	require.GreaterOrEqual(t, i, 0, "pull request #%d is on the board", number)

	return snap.PullRequests[i]
}
