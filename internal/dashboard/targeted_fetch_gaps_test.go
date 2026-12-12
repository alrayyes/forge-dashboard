package dashboard_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTargetedFetch_AnIssueTheMergeClosesLeavesTheBoardWithItsOwnDelivery(t *testing.T) {
	t.Parallel()

	issueClosed := dashboard.Fact{Kind: dashboard.FactIssueClosed, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 7}
	merged := dashboard.Fact{Kind: dashboard.FactPullRequestMerged, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1}

	t.Run("the merge, then the forge's delivery for the issue", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		require.True(t, f.deliver(t, merged))
		ok := f.deliver(t, issueClosed)

		assert.True(t, ok, "taken by the targeted path")
		assert.Equal(t, []int{8}, boardIssueNumbers(f.agg.Get()), "the issue is off the board")
		assert.Zero(t, f.src.repoFetchCallCount(tfRepo), "with no repository refetch")
	})
	t.Run("the delivery for the issue, then the merge", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		require.True(t, f.deliver(t, issueClosed))
		ok := f.deliver(t, merged)

		assert.True(t, ok)
		assert.Equal(t, []int{8}, boardIssueNumbers(f.agg.Get()))
		assert.Zero(t, f.src.repoFetchCallCount(tfRepo))
	})
	t.Run("the merge alone leaves the issue, whose own delivery closes it", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		require.True(t, f.deliver(t, merged))

		assert.Equal(t, []int{7, 8}, boardIssueNumbers(f.agg.Get()))
	})
}

func TestTargetedFetch_ACheckForACommitNoRowHoldsFetchesNothing(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)
	unknown := dashboard.Fact{Kind: dashboard.FactCheck, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Commit: "9999999999999999999999999999999999999999"}

	ok := f.deliver(t, unknown)

	assert.True(t, ok, "the delivery is taken, so no repository refetch follows")
	assert.Zero(t, f.src.batchCount(), "no pull request is asked about")
	assert.Zero(t, f.src.branchReads(), "the default branch is not read")
	assert.Zero(t, f.src.repoFetchCallCount(tfRepo), "the repository is not fetched")
}

func TestTargetedFetch_WhatItCannotTrustIsRefusedWithoutArmingAnything(t *testing.T) {
	t.Parallel()
	review := dashboard.Fact{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1}

	t.Run("a relisted repository", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Relisted: true, Facts: []dashboard.Fact{review}}, "o", "a")

		assert.False(t, ok)
	})
	t.Run("a delivery with no facts", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo}, "o", "a")

		assert.False(t, ok)
	})
}

func TestTargetedFetch_AnAnswerThatIsNotWholeEscalatesToTheRepository(t *testing.T) {
	t.Parallel()

	two := []dashboard.Fact{
		{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1},
		{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 3},
	}
	ref := func(n int) dashboard.PullRequestRef {
		return dashboard.PullRequestRef{Forge: dashboard.ForgeGitHub, Owner: "o", Name: "a", FullName: tfRepo, Number: n}
	}
	pr := func(n int) dashboard.PullRequest {
		return dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: n, BaseBranch: "main"}
	}

	cases := map[string]dashboard.PendingResult{
		"one ref failed and its answer is missing":      {Pulls: []dashboard.PullRequest{pr(1)}, Failed: []dashboard.PullRequestRef{ref(3)}},
		"one ref is neither answered nor failed":        {Pulls: []dashboard.PullRequest{pr(1)}},
		"a ref failed although every ref has an answer": {Pulls: []dashboard.PullRequest{pr(1), pr(3)}, Failed: []dashboard.PullRequestRef{ref(3)}},
	}
	for name, answer := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newTargetFixture(t)
			f.src.answer = func([]dashboard.PullRequestRef) dashboard.PendingResult { return answer }

			ok := f.deliver(t, two...)

			assert.True(t, ok)
			assert.Equal(t, 1, f.src.repoFetchCallCount(tfRepo), "the repository is fetched in full in its place")
		})
	}

	t.Run("an answer for every ref does not", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)
		f.src.answer = func([]dashboard.PullRequestRef) dashboard.PendingResult {
			return dashboard.PendingResult{Pulls: []dashboard.PullRequest{pr(1)}, Closed: []dashboard.PullRequestRef{ref(3)}}
		}

		f.deliver(t, two...)

		assert.Zero(t, f.src.repoFetchCallCount(tfRepo))
	})
}

func TestTargetedFetch_AnErrorEscalatesToTheRepositoryEvenWithEveryAnswer(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)
	f.src.err = errors.New("cut off after the last answer")
	f.src.partial = dashboard.PendingResult{Pulls: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1, BaseBranch: "main"}}}

	ok := f.deliver(t, dashboard.Fact{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1})

	assert.True(t, ok)
	assert.Equal(t, 1, f.src.repoFetchCallCount(tfRepo), "the repository is fetched in full in its place")
}

func TestTargetedFetch_ADeliveryDuringAFailingFetchDoesNotNarrowTheRepositoryRefetch(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)
	review := func(n int) dashboard.RepoChange {
		return dashboard.RepoChange{
			Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main",
			Facts: []dashboard.Fact{{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: n}},
		}
	}
	var first sync.Once
	f.src.answer = func([]dashboard.PullRequestRef) dashboard.PendingResult {
		first.Do(func() {
			assert.True(t, f.agg.RefreshTargetedDebounced(t.Context(), review(3), "o", "a"))
		})

		return dashboard.PendingResult{}
	}

	require.True(t, f.deliver(t, review(1).Facts...))

	assert.Equal(t, 1, f.src.batchCount(), "the second delivery's target is not asked about alone")
	assert.Equal(t, 1, f.src.repoFetchCallCount(tfRepo), "the repository fetch covers it and the failed one")
}

func TestTargetedFetch_ABurstKeepsTheBranchReadALaterPullRequestFactDoesNotNeed(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)

	for _, fact := range []dashboard.Fact{
		tf(dashboard.FactRelease),
		{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 3},
	} {
		require.True(t, f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{
			Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main", Facts: []dashboard.Fact{fact},
		}, "o", "a"))
	}
	f.clock.Advance(time.Minute)

	f.wantTargeted(t, true, []int{3}, 1)
}

func TestTargetedFetch_AReopenedIssueHasItsRepositoryRefetched(t *testing.T) {
	t.Parallel()

	for _, forge := range []dashboard.Forge{dashboard.ForgeGitHub, dashboard.ForgeForgejo} {
		t.Run(string(forge), func(t *testing.T) {
			t.Parallel()
			src := newFakeRepoRefresherSource()
			src.forge = forge
			src.setRepo(tfRepo, nil)
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())

			ok := agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{
				Forge: forge, Repo: tfRepo,
				Facts: []dashboard.Fact{{Kind: dashboard.FactIssueReopened, Forge: forge, Repo: tfRepo, Number: 7}},
			}, "o", "a")

			assert.False(t, ok, "only a repository read brings the issue back")
		})
	}
}

func TestTargetedFetch_ALinkingPullRequestInAnotherRepositoryIsAskedAboutThere(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)
	f.src.setRepo("p/b", []dashboard.PullRequest{{
		Forge: dashboard.ForgeGitHub, Repo: "p/b", Number: 1,
		ClosesIssues: []dashboard.IssueRef{{Repo: tfRepo, Number: 7}},
	}})
	f.agg.Refresh(t.Context())

	ok := f.deliver(t, dashboard.Fact{Kind: dashboard.FactIssueClosed, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 7})

	require.True(t, ok)
	assert.Equal(t, []dashboard.PullRequestRef{
		{Forge: dashboard.ForgeGitHub, Owner: "o", Name: "a", FullName: tfRepo, Number: 1},
		{Forge: dashboard.ForgeGitHub, Owner: "p", Name: "b", FullName: "p/b", Number: 1},
	}, f.src.lastBatch())
}

// costlyTargets is a source whose answer about pull requests costs GraphQL
// points, as GitHub's does.
type costlyTargets struct {
	*costlySource
}

func (s *costlyTargets) RefreshPending(ctx context.Context, refs []dashboard.PullRequestRef) (dashboard.PendingResult, error) {
	s.stats.AddCost(ctx, string(dashboard.ForgeGitHub), "token", s.cost)

	return s.costlySource.RefreshPending(ctx, refs)
}

func TestTargetedFetch_ACostlyFetchHoldsTheRepositoryBackLikeAnyWebhookFetch(t *testing.T) {
	t.Parallel()

	clock := newFakeTimers()
	base := &costlySource{budgetSource: newBudgetSource(graphQL, 5000), cost: 20, stats: apistats.New()} // 144 seconds of the share
	base.resets = clock.Now().Add(2 * time.Hour)
	src := &costlyTargets{costlySource: base}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(clock.Now), dashboard.WithDebounceTimer(clock.After))
	agg.Refresh(t.Context())
	deliver := func() {
		require.True(t, agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{
			Forge: dashboard.ForgeGitHub, Repo: "me/a",
			Facts: []dashboard.Fact{{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: "me/a", Number: 1}},
		}, "me", "a"))
	}

	deliver()
	clock.Advance(2 * time.Second)
	require.Equal(t, 1, src.batchCount())
	deliver()
	clock.Advance(100 * time.Second)

	assert.Equal(t, 1, src.batchCount(), "still paying for the last one")

	clock.Advance(44 * time.Second)

	assert.Equal(t, 2, src.batchCount(), "and it runs when it is paid for")
}

// gatedBranch reads the default branch only when the test lets it, and answers
// each read with a different commit.
type gatedBranch struct {
	*targetSource

	gmu     sync.Mutex
	reads   int
	gates   []chan struct{}
	started chan int
}

func newGatedBranch(gates int) *gatedBranch {
	g := &gatedBranch{targetSource: &targetSource{batchSource: newBatchSource()}, started: make(chan int, gates)}
	for range gates {
		g.gates = append(g.gates, make(chan struct{}))
	}

	return g
}

func (g *gatedBranch) FetchMainBranch(context.Context, string, string, string) (dashboard.MainBranch, error) {
	g.gmu.Lock()
	i := g.reads
	g.reads++
	g.gmu.Unlock()
	g.started <- i
	<-g.gates[i]
	row := tfMainBranch()
	row.Commit = &dashboard.MainBranchCommit{SHA: []string{"aaaaaaa", "bbbbbbb"}[i]}

	return row, nil
}

func (g *gatedBranch) commit(snap dashboard.Snapshot) string {
	return snap.MainBranches[0].Commit.SHA
}

type gatedFixture struct {
	clock *fakeTimers
	src   *gatedBranch
	agg   *dashboard.Aggregator
}

func newGatedFixture(t *testing.T) *gatedFixture {
	t.Helper()

	clock := newFakeTimers()
	src := newGatedBranch(2)
	src.setRepo(tfRepo, nil)
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(clock.Now), dashboard.WithDebounceTimer(clock.After))
	agg.Refresh(t.Context())

	return &gatedFixture{clock: clock, src: src, agg: agg}
}

// startRead delivers a release and returns once the read it causes is waiting
// for the test.
func (f *gatedFixture) startRead(t *testing.T, want int) {
	t.Helper()

	require.True(t, f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main",
		Facts: []dashboard.Fact{{Kind: dashboard.FactRelease, Forge: dashboard.ForgeGitHub, Repo: tfRepo}},
	}, "o", "a"))
	f.clock.AdvanceWithoutWaiting(time.Minute)
	select {
	case got := <-f.src.started:
		require.Equal(t, want, got)
	case <-time.After(5 * time.Second):
		require.FailNow(t, "the read did not start")
	}
}

func TestTargetedFetch_AnOlderBranchReadFinishingLateDoesNotReplaceANewerOne(t *testing.T) {
	t.Parallel()
	f := newGatedFixture(t)
	f.startRead(t, 0)
	f.startRead(t, 1)

	close(f.src.gates[1])
	require.Eventually(t, func() bool { return f.src.commit(f.agg.Get()) == "bbbbbbb" }, 5*time.Second, time.Millisecond)
	close(f.src.gates[0])
	f.clock.Wait()

	assert.Equal(t, "bbbbbbb", f.src.commit(f.agg.Get()), "the newer read stays")
}

func TestTargetedFetch_ABranchReadThatBeganBeforeARepositoryReadOfTheRowDoesNotReplaceIt(t *testing.T) {
	t.Parallel()
	f := newGatedFixture(t)
	f.startRead(t, 0)
	require.True(t, f.agg.RefreshRepoDebounced(t.Context(), dashboard.ForgeGitHub, "o", "a", tfRepo))
	f.clock.AdvanceWithoutWaiting(time.Minute)
	require.Equal(t, 1, <-f.src.started)
	close(f.src.gates[1])
	require.Eventually(t, func() bool { return f.src.commit(f.agg.Get()) == "bbbbbbb" }, 5*time.Second, time.Millisecond)

	close(f.src.gates[0])
	f.clock.Wait()

	assert.Equal(t, "bbbbbbb", f.src.commit(f.agg.Get()), "the repository read's row stays")
}

func TestTargetedFetch_ABranchReadThatBeganBeforeAFullReadListedTheRowIsDropped(t *testing.T) {
	t.Parallel()
	f := newGatedFixture(t)
	f.startRead(t, 0)
	f.agg.Refresh(t.Context())
	before := f.src.commit(f.agg.Get())

	close(f.src.gates[0])
	f.clock.Wait()

	assert.Equal(t, before, f.src.commit(f.agg.Get()), "the full read's row stays")
}

// A delivery is applied to the board as it arrives and its refresh is started
// on another goroutine, which can run after a later delivery has been applied.
// Naming what the earlier one needs fetched must not apply its state again, or
// a late close undoes the reopen that followed it (#7164).
func TestTargetedFetch_ALateRefreshOfACloseLeavesAReopenInPlace(t *testing.T) {
	t.Parallel()

	for name, c := range map[string]struct {
		closed, reopened dashboard.FactKind
		number           int
	}{
		"a closed pull request": {dashboard.FactPullRequestClosed, dashboard.FactPullRequestReopened, 1},
		"a merged pull request": {dashboard.FactPullRequestMerged, dashboard.FactPullRequestReopened, 1},
		"a closed issue":        {dashboard.FactIssueClosed, dashboard.FactIssueReopened, 7},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newTargetFixture(t)
			closed, reopened := tf(c.closed), tf(c.reopened)
			closed.Number, reopened.Number = c.number, c.number

			f.agg.Report(closed)
			f.agg.Report(reopened)
			// The reopen's goroutine runs first, the close's after it.
			f.refreshAsAWebhookDoes(t, reopened)
			f.refreshAsAWebhookDoes(t, closed)
			f.clock.Advance(time.Minute)

			var pulls []int
			for _, pr := range f.agg.Get().PullRequests {
				pulls = append(pulls, pr.Number)
			}
			assert.ElementsMatch(t, []int{1, 2, 3, 4}, pulls)
			assert.ElementsMatch(t, []int{7, 8}, boardIssueNumbers(f.agg.Get()))
		})
	}
}

// refreshAsAWebhookDoes starts the refresh of one delivery the way the handler
// does: by its rows, else the whole repository.
func (f *targetFixture) refreshAsAWebhookDoes(t *testing.T, fact dashboard.Fact) {
	t.Helper()

	change := dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main", Facts: []dashboard.Fact{fact}}
	if !f.agg.RefreshTargetedDebounced(t.Context(), change, "o", "a") {
		require.True(t, f.agg.RefreshRepoDebounced(t.Context(), dashboard.ForgeGitHub, "o", "a", tfRepo))
	}
}
