package dashboard_test

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Characterisation tests for #5243: what each write path does to the snapshot
// today, so routing them through one apply path can be shown to change nothing.

func twoRepoBoard(t *testing.T) (*fakeRepoRefresherSource, *dashboard.Aggregator) {
	t.Helper()

	src := newFakeRepoRefresherSource()
	for number, repo := range map[int]string{1: "alrayyes/a", 2: "alrayyes/b"} {
		src.setRepo(repo, []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: repo, Number: number}})
		src.issues[repo] = []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: repo, Number: number + 10}}
	}
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	require.Len(t, agg.Get().PullRequests, 2)
	require.Len(t, agg.Get().Issues, 2)

	return src, agg
}

func TestAggregator_RefreshRepo_AFailedReadChangesNothingAndTellsNobody(t *testing.T) {
	t.Parallel()

	src, agg := twoRepoBoard(t)
	before := agg.Get()
	ch, unsubscribe := agg.Subscribe()
	defer unsubscribe()
	// Anything waiting from before the read is not what the read told.
	for len(ch) > 0 {
		<-ch
	}
	src.setRepo("alrayyes/a", nil)
	src.failRepoFetches(errors.New("boom"))

	agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")

	assert.Equal(t, before, agg.Get())
	assert.Empty(t, ch, "a failed read has nothing to tell")
}

func TestAggregator_RefreshRepo_AnEmptyReadRemovesOnlyThatReposRows(t *testing.T) {
	t.Parallel()

	src, agg := twoRepoBoard(t)
	before := agg.Get()
	src.setRepo("alrayyes/a", nil)
	src.issues["alrayyes/a"] = nil

	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a"))

	after := agg.Get()
	require.Len(t, after.PullRequests, 1)
	assert.Equal(t, "alrayyes/b", after.PullRequests[0].Repo)
	require.Len(t, after.Issues, 1)
	assert.Equal(t, "alrayyes/b", after.Issues[0].Repo)
	assert.Equal(t, before.Repos, after.Repos, "the repo stays tracked")
	assert.Equal(t, before.Forges, after.Forges, "a one-repo read says nothing about the forge")
}

// hookedSource is a refresher whose repositories already carry our webhook, so
// a pass that upgrades hooks has something to ask the forge.
type hookedSource struct {
	*fakeRepoRefresherSource

	upgrades atomic.Int32
}

func (s *hookedSource) Fetch(ctx context.Context) dashboard.Result {
	res := s.fakeRepoRefresherSource.Fetch(ctx)
	for i := range res.Repos {
		res.Repos[i].HasWebhook = true
	}

	return res
}

func (s *hookedSource) UpgradeWebhook(context.Context, string, string, string, string) (bool, error) {
	s.upgrades.Add(1)

	return false, nil
}

// titledPR is a pull request a rebase or branch update would still apply to.
func titledPR(title string) dashboard.PullRequest {
	return dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Title: title, Behind: true}
}

func savedBoard(t *testing.T, src dashboard.Source, cache *memSnapshotCache) *dashboard.Aggregator {
	t.Helper()
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithSnapshotCache(cache))
	agg.Refresh(t.Context())
	written, _ := cache.writes()
	require.Equal(t, []string{"alrayyes/a"}, written, "the full refresh saves")

	return agg
}

func readRepoA(t *testing.T, agg *dashboard.Aggregator) {
	t.Helper()
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a"))
}

func TestAggregator_RefreshRepo_AdvancesGeneratedAtButSavesAndUpgradesNothing(t *testing.T) {
	t.Parallel()

	src := &hookedSource{fakeRepoRefresherSource: newFakeRepoRefresherSource()}
	src.setRepo("alrayyes/a", []dashboard.PullRequest{titledPR("old")})
	cache := &memSnapshotCache{}
	agg := savedBoard(t, src, cache)
	// Enabled after the first refresh, so only the read could start a pass.
	agg.EnableWebhookUpgrade(t.Context(), fakeCreds{}, "https://dash.example", dashboard.NewWebhookUpgrades(0))
	before := agg.Get()
	src.setRepo("alrayyes/a", []dashboard.PullRequest{titledPR("new")})
	time.Sleep(time.Millisecond)

	readRepoA(t, agg)
	agg.WaitWebhookUpgrade()

	require.Equal(t, "new", agg.Get().PullRequests[0].Title)
	assert.True(t, agg.Get().GeneratedAt.After(before.GeneratedAt))
	written, removed := cache.writes()
	assert.Equal(t, []string{"alrayyes/a"}, written, "the read saves nothing")
	assert.Empty(t, removed)
	assert.Zero(t, src.upgrades.Load())
}

func TestAggregator_ConfirmedActionsLeaveGeneratedAtAndTheSavedRowsAlone(t *testing.T) {
	t.Parallel()

	const forge, repo = dashboard.ForgeGitHub, "alrayyes/a"
	for name, act := range map[string]func(*dashboard.Aggregator){
		"a merge or close": func(a *dashboard.Aggregator) { a.MarkSettled(forge, repo, 1) },
		"a bot rebase": func(a *dashboard.Aggregator) {
			a.RecordBotRequest(forge, repo, 1, dashboard.BotDependabot, dashboard.BotRebase)
		},
		"a Renovate rebase":       func(a *dashboard.Aggregator) { a.RecordRenovateRebase(forge, repo, 1) },
		"a Renovate box tick":     func(a *dashboard.Aggregator) { a.SetRenovateRebaseBox(forge, repo, 1, true) },
		"an Update branch accept": func(a *dashboard.Aggregator) { a.RecordUpdateRequest(forge, repo, 1) },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			src := newFakeRepoRefresherSource()
			src.setRepo(repo, []dashboard.PullRequest{titledPR("old")})
			cache := &memSnapshotCache{}
			agg := savedBoard(t, src, cache)
			before := agg.Get()
			time.Sleep(time.Millisecond)

			act(agg)

			require.NotEqual(t, before.PullRequests, agg.Get().PullRequests, "the action shows on the board")
			assert.Equal(t, before.GeneratedAt, agg.Get().GeneratedAt)
			written, removed := cache.writes()
			assert.Equal(t, []string{repo}, written, "the action saves nothing")
			assert.Empty(t, removed)
		})
	}
}

func TestAggregator_RefreshRepo_PutsPendingRequestsOnTheRowsItReads(t *testing.T) {
	t.Parallel()

	src := newFakeRepoRefresherSource()
	src.setRepo("alrayyes/a", []dashboard.PullRequest{titledPR("old")})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	agg.RecordBotRequest(dashboard.ForgeGitHub, "alrayyes/a", 1, dashboard.BotDependabot, dashboard.BotRebase)
	agg.RecordUpdateRequest(dashboard.ForgeGitHub, "alrayyes/a", 1)
	before := agg.Get().PullRequests[0]
	src.setRepo("alrayyes/a", []dashboard.PullRequest{titledPR("new")})

	readRepoA(t, agg)

	after := agg.Get().PullRequests[0]
	require.Equal(t, "new", after.Title)
	require.NotNil(t, before.BotRequest)
	require.NotNil(t, before.UpdateRequest)
	assert.Equal(t, before.BotRequest, after.BotRequest)
	assert.Equal(t, before.UpdateRequest, after.UpdateRequest)
}

func TestAggregator_RefreshRepo_AReadOlderThanABoxTickKeepsTheTick(t *testing.T) {
	t.Parallel()

	var hold atomic.Bool
	entered, release := make(chan struct{}), make(chan struct{})
	src := newFakeRepoRefresherSource()
	src.onFetchRepo = func(string) {
		if hold.CompareAndSwap(true, false) {
			close(entered)
			<-release
		}
	}
	src.setRepo("alrayyes/a", []dashboard.PullRequest{titledPR("old")})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	hold.Store(true)
	done := make(chan struct{})
	go func() {
		defer close(done)
		agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")
	}()
	<-entered
	agg.SetRenovateRebaseBox(dashboard.ForgeGitHub, "alrayyes/a", 1, true)

	close(release)
	<-done

	assert.True(t, agg.Get().PullRequests[0].RenovateRebaseRequested, "the read began before the tick")

	readRepoA(t, agg)

	assert.False(t, agg.Get().PullRequests[0].RenovateRebaseRequested, "a later read has the last word")
}

func TestAggregator_RefreshRepo_AReadAFullRefreshOvertookTellsNobody(t *testing.T) {
	t.Parallel()

	var hold atomic.Bool
	entered, release := make(chan struct{}), make(chan struct{})
	src := newFakeRepoRefresherSource()
	src.onFetchRepo = func(string) {
		if hold.CompareAndSwap(true, false) {
			close(entered)
			<-release
		}
	}
	src.setRepo("alrayyes/a", []dashboard.PullRequest{titledPR("old")})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	hold.Store(true)
	done := make(chan struct{})
	go func() {
		defer close(done)
		agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")
	}()
	<-entered
	agg.Refresh(t.Context())
	before := agg.Get()
	ch, unsubscribe := agg.Subscribe()
	defer unsubscribe()
	for len(ch) > 0 {
		<-ch
	}

	close(release)
	<-done

	assert.Equal(t, before, agg.Get())
	assert.Empty(t, ch, "nothing was written, so there is nothing to tell")
}
