package dashboard_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	tfHeadSHA = "1111111111111111111111111111111111111111"
	tfMainSHA = "2222222222222222222222222222222222222222"
	tfRepo    = "o/a"
)

// targetSource is a source that answers single pull requests in a batch and
// re-reads a default branch on its own, and counts both.
type targetSource struct {
	*batchSource

	tmu         sync.Mutex
	branchCalls int
	branchErr   error
}

func (s *targetSource) Fetch(ctx context.Context) dashboard.Result {
	res := s.batchSource.Fetch(ctx)
	res.MainBranches = []dashboard.MainBranch{tfMainBranch()}

	return res
}

func (s *targetSource) FetchMainBranch(context.Context, string, string, string) (dashboard.MainBranch, error) {
	s.tmu.Lock()
	defer s.tmu.Unlock()
	s.branchCalls++
	if s.branchErr != nil {
		return dashboard.MainBranch{}, s.branchErr
	}
	row := tfMainBranch()
	row.Status = dashboard.MainBranchFailed

	return row, nil
}

func (s *targetSource) branchReads() int {
	s.tmu.Lock()
	defer s.tmu.Unlock()

	return s.branchCalls
}

func tfMainBranch() dashboard.MainBranch {
	return dashboard.MainBranch{Forge: dashboard.ForgeGitHub, FullName: tfRepo, Branch: "main", Commit: &dashboard.MainBranchCommit{SHA: dashboard.ShortSHA(tfMainSHA)}}
}

// targetFixture is a board of repo o/a: #1 (feature to main, closes issue 7),
// #2 stacked on it, #3 on main from another branch, #4 on a release branch, and
// issues 7 and 8.
type targetFixture struct {
	clock *fakeTimers
	src   *targetSource
	agg   *dashboard.Aggregator
}

func newTargetFixture(t *testing.T, opts ...dashboard.AggregatorOption) *targetFixture {
	t.Helper()

	clock := newFakeTimers()
	src := &targetSource{batchSource: newBatchSource()}
	closes := []dashboard.IssueRef{{Repo: tfRepo, Number: 7}}
	src.setRepo(tfRepo, []dashboard.PullRequest{
		{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1, Title: "one", BaseBranch: "main", HeadBranch: "feature", HeadSHA: tfHeadSHA, ClosesIssues: closes},
		{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 2, Title: "two", BaseBranch: "feature", HeadBranch: "child"},
		{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 3, Title: "three", BaseBranch: "main", HeadBranch: "other"},
		{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 4, Title: "four", BaseBranch: "release/1.0", HeadBranch: "fix"},
	})
	src.issues[tfRepo] = []dashboard.Issue{
		{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 7, Title: "seven"},
		{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 8, Title: "eight"},
	}
	opts = append(opts, dashboard.WithClock(clock.Now), dashboard.WithDebounceTimer(clock.After))
	agg := dashboard.NewAggregator([]dashboard.Source{src}, opts...)
	agg.Refresh(t.Context())
	require.Len(t, agg.Get().PullRequests, 4)

	return &targetFixture{clock: clock, src: src, agg: agg}
}

// deliver names what facts need fetched and takes what they close off the board.
// The handler reports those before it names, which leaves a merge nothing to
// reach and has the whole repository fetched; naming first keeps these tests
// about what each fact reaches.
func (f *targetFixture) deliver(t *testing.T, facts ...dashboard.Fact) bool {
	t.Helper()

	ok := f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main", Facts: facts}, "o", "a")
	for _, fact := range facts {
		switch fact.Kind {
		case dashboard.FactPullRequestMerged, dashboard.FactPullRequestClosed, dashboard.FactIssueClosed:
			f.agg.Report(fact)
		}
	}
	f.clock.Advance(time.Minute)

	return ok
}

func (f *targetFixture) askedAbout() []int {
	var numbers []int
	for _, ref := range f.src.lastBatch() {
		numbers = append(numbers, ref.Number)
	}
	slices.Sort(numbers)

	return numbers
}

func tf(kind dashboard.FactKind) dashboard.Fact {
	return dashboard.Fact{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: tfRepo}
}

func (f *targetFixture) wantTargeted(t *testing.T, ok bool, prs []int, branchReads int) {
	t.Helper()

	assert.True(t, ok, "the delivery is taken by the targeted path")
	assert.Equal(t, prs, f.askedAbout(), "pull requests asked about")
	assert.Equal(t, branchReads, f.src.branchReads(), "default branch reads")
	assert.Zero(t, f.src.repoFetchCallCount(tfRepo), "the whole repository is not fetched")
}

func TestTargetedFetch_EachEventInTheTableReachesItsRowsWithoutARepositoryRefetch(t *testing.T) {
	t.Parallel()

	with := func(kind dashboard.FactKind, set func(*dashboard.Fact)) dashboard.Fact {
		fact := tf(kind)
		set(&fact)

		return fact
	}

	t.Run("a check for a pull request head asks about that pull request only", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, with(dashboard.FactCheck, func(x *dashboard.Fact) { x.Commit = tfHeadSHA }))

		f.wantTargeted(t, ok, []int{1}, 0)
	})
	t.Run("a check for the main branch tip reads the main branch only", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, with(dashboard.FactCheck, func(x *dashboard.Fact) { x.Commit = tfMainSHA }))

		assert.True(t, ok)
		assert.Zero(t, f.src.batchCount())
		assert.Equal(t, 1, f.src.branchReads())
		assert.Zero(t, f.src.repoFetchCallCount(tfRepo))
		assert.Equal(t, dashboard.MainBranchFailed, f.agg.Get().MainBranches[0].Status, "the row is the one just read")
	})
	t.Run("a push to the default branch asks about pull requests on it and reads the row", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, with(dashboard.FactPush, func(x *dashboard.Fact) { x.Branch = "main" }))

		f.wantTargeted(t, ok, []int{1, 3}, 1)
	})
	t.Run("a push to a head branch asks about its pull request and the ones on it", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, with(dashboard.FactPush, func(x *dashboard.Fact) { x.Branch = "feature" }))

		f.wantTargeted(t, ok, []int{1, 2}, 0)
	})
	t.Run("a pull request change asks about it and its stack neighbour, not its issue", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, with(dashboard.FactPullRequestChanged, func(x *dashboard.Fact) { x.Number = 1 }))

		f.wantTargeted(t, ok, []int{1, 2}, 0)
		assert.Len(t, f.agg.Get().Issues, 2, "the issue row is kept and re-linked from the pull request")
	})
	t.Run("a merge removes the pull request and asks about the others on its base and the main branch", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, with(dashboard.FactPullRequestMerged, func(x *dashboard.Fact) { x.Number = 1 }))

		f.wantTargeted(t, ok, []int{2, 3}, 1)
		for _, pr := range f.agg.Get().PullRequests {
			assert.NotEqual(t, 1, pr.Number)
		}
	})
	t.Run("a review asks about its pull request", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, with(dashboard.FactReview, func(x *dashboard.Fact) { x.Number = 3 }))

		f.wantTargeted(t, ok, []int{3}, 0)
	})
	t.Run("a comment on a pull request asks about it", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, with(dashboard.FactComment, func(x *dashboard.Fact) { x.Number = 4 }))

		f.wantTargeted(t, ok, []int{4}, 0)
	})
	t.Run("a release reads the main branch only", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, tf(dashboard.FactRelease))

		assert.True(t, ok)
		assert.Zero(t, f.src.batchCount())
		assert.Equal(t, 1, f.src.branchReads())
		assert.Zero(t, f.src.repoFetchCallCount(tfRepo))
	})
	t.Run("a removed release reads the main branch only", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, tf(dashboard.FactReleaseRemoved))

		assert.True(t, ok)
		assert.Zero(t, f.src.batchCount())
		assert.Equal(t, 1, f.src.branchReads())
		assert.Zero(t, f.src.repoFetchCallCount(tfRepo))
	})
	t.Run("an advisory reads the main branch only", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, tf(dashboard.FactAdvisory))

		assert.True(t, ok)
		assert.Zero(t, f.src.batchCount())
		assert.Equal(t, 1, f.src.branchReads())
		assert.Zero(t, f.src.repoFetchCallCount(tfRepo))
	})
	t.Run("a branch rule asks about pull requests on a matching base", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.deliver(t, with(dashboard.FactBranchRule, func(x *dashboard.Fact) { x.Branch = "release/*" }))

		f.wantTargeted(t, ok, []int{4}, 0)
	})
}

func TestTargetedFetch_WhatItCannotNameKeepsTheRepositoryRefetch(t *testing.T) {
	t.Parallel()

	cases := map[string]dashboard.Fact{
		"an issue change, since an issue is not fetched alone": {Kind: dashboard.FactIssueChanged, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 7},
		"a comment on an issue":                                {Kind: dashboard.FactComment, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 7},
		"a repository change":                                  {Kind: dashboard.FactRepository, Forge: dashboard.ForgeGitHub, Repo: tfRepo},
		"a pull request the board does not hold":               {Kind: dashboard.FactPullRequestChanged, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 99},
	}
	for name, fact := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newTargetFixture(t)

			assert.False(t, f.deliver(t, fact), "the caller falls back to today's refetch")
			assert.Zero(t, f.src.batchCount())
		})
	}

	t.Run("a delivery that can't be matched to rows", func(t *testing.T) {
		t.Parallel()
		f := newTargetFixture(t)

		ok := f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Unfiltered: true, Facts: []dashboard.Fact{{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1}}}, "o", "a")

		assert.False(t, ok)
	})
	t.Run("a source that can't answer single pull requests", func(t *testing.T) {
		t.Parallel()
		src := newFakeRepoRefresherSource()
		src.setRepo(tfRepo, []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1}})
		agg := dashboard.NewAggregator([]dashboard.Source{src})
		agg.Refresh(t.Context())

		ok := agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Facts: []dashboard.Fact{{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1}}}, "o", "a")

		assert.False(t, ok)
	})
}

func TestTargetedFetch_AFailedFetchRemovesNothingAndTheRepositoryIsRefetchedLater(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)
	f.src.err = errors.New("boom")
	f.src.failRepoFetches(errors.New("boom"))
	before := f.agg.Get()

	ok := f.deliver(t, dashboard.Fact{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1})

	assert.True(t, ok)
	assert.Equal(t, 1, f.src.batchCount(), "the targeted fetch was tried")
	assert.Equal(t, 1, f.src.repoFetchCallCount(tfRepo), "and the item was kept for the repository refetch")
	assert.Equal(t, before.PullRequests, f.agg.Get().PullRequests, "nothing is removed or changed")
	assert.Equal(t, before.Issues, f.agg.Get().Issues)
}

func TestTargetedFetch_AFailedMainBranchReadKeepsTheRowAndEscalates(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)
	f.src.branchErr = errors.New("boom")

	ok := f.deliver(t, tf(dashboard.FactRelease))

	assert.True(t, ok)
	assert.Equal(t, tfMainBranch().Status, f.agg.Get().MainBranches[0].Status)
	assert.Equal(t, 1, f.src.repoFetchCallCount(tfRepo))
}

func TestTargetedFetch_EventsInOneBurstAreAskedAboutOnce(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)

	for _, n := range []int{1, 3, 1} {
		require.True(t, f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Facts: []dashboard.Fact{{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: n}}}, "o", "a"))
		f.clock.Advance(100 * time.Millisecond)
	}
	f.clock.Advance(time.Minute)

	assert.Equal(t, 1, f.src.batchCount())
	assert.Equal(t, []int{1, 3}, f.askedAbout())
}

func TestTargetedFetch_ARepositoryRefetchInTheSameBurstCoversTheTargets(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)

	require.True(t, f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Facts: []dashboard.Fact{{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1}}}, "o", "a"))
	require.True(t, f.agg.RefreshRepoDebounced(t.Context(), dashboard.ForgeGitHub, "o", "a", tfRepo))
	f.clock.Advance(time.Minute)

	assert.Zero(t, f.src.batchCount())
	assert.Equal(t, 1, f.src.repoFetchCallCount(tfRepo))
}

// trustChecks gives GitHub check facts the record they need, through the same
// calls the webhook and the panel make: twenty facts, each met by a read that
// says the same.
func (f *targetFixture) trustChecks(t *testing.T) {
	t.Helper()

	var facts []dashboard.CheckFact
	var reads []dashboard.Check
	for i := range 20 {
		name := fmt.Sprintf("job-%d", i)
		facts = append(facts, dashboard.CheckFact{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Commit: tfHeadSHA, Source: "workflow", Name: name, Status: dashboard.CheckStatusInProgress})
		reads = append(reads, dashboard.Check{Name: name, Status: dashboard.CheckStatusInProgress})
	}
	f.agg.RecordCheckFacts(facts)
	f.clock.Advance(time.Second)
	f.agg.CompareChecks(dashboard.ForgeGitHub, tfRepo, 1, reads, f.clock.Now())
	require.Empty(t, f.agg.CheckDisagreements())
}

func TestTargetedFetch_ATrustedCheckFactMarksTheRowAndTheReadThatFollowsEndsIt(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)
	f.trustChecks(t)
	change := dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main",
		Facts: []dashboard.Fact{{Kind: dashboard.FactCheck, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Commit: tfHeadSHA}},
	}
	rechecking := func() []int {
		var out []int
		for _, pr := range f.agg.Get().PullRequests {
			if pr.Rechecking {
				out = append(out, pr.Number)
			}
		}

		return out
	}

	require.True(t, f.agg.RefreshTargetedDebounced(t.Context(), change, "o", "a"))
	require.True(t, f.agg.RefreshTargetedDebounced(t.Context(), change, "o", "a"), "a delivery twice")
	assert.Equal(t, []int{1}, rechecking(), "the row says so while the read is waited for")

	f.clock.Advance(time.Minute)

	assert.Equal(t, []int{1}, f.askedAbout(), "the pull request is queued as the target, not the repository")
	assert.Zero(t, f.src.repoFetchCallCount(tfRepo))
	assert.Empty(t, rechecking(), "the read that began after the fact answers it")
}

// A closed, deleted or transferred sub-issue changes its parent's counts, and
// the delivery only names the sub-issue, so the repository is read again.
func TestTargetedFetch_AClosedIssueUnderAnUnfinishedParentKeepsTheRepositoryRefetch(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		progress dashboard.SubIssueProgress
		refetch  bool
	}{
		"a parent with sub-issues open":  {dashboard.SubIssueProgress{Done: 3, Total: 7}, true},
		"a parent with all of them done": {dashboard.SubIssueProgress{Done: 7, Total: 7}, false},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newTargetFixture(t)
			f.src.issues[tfRepo][0].SubIssues = &tc.progress
			f.agg.Refresh(t.Context())
			closed := tf(dashboard.FactIssueClosed)
			closed.Number = 8
			// The handler reports the close before it asks what to fetch.
			f.agg.Report(closed)

			ok := f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Facts: []dashboard.Fact{closed}}, "o", "a")

			assert.Equal(t, !tc.refetch, ok)
		})
	}
}

// A closed blocker frees the issues it blocked, and the delivery only names the
// blocker, so the repository is read again while it holds a blocked issue.
func TestTargetedFetch_AClosedIssueInARepositoryWithABlockedIssueKeepsTheRepositoryRefetch(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		blocked *dashboard.BlockedBy
		refetch bool
	}{
		"an issue blocked":     {&dashboard.BlockedBy{Open: 1}, true},
		"nothing blocked here": {nil, false},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newTargetFixture(t)
			f.src.issues[tfRepo][0].BlockedBy = tc.blocked
			f.agg.Refresh(t.Context())
			closed := tf(dashboard.FactIssueClosed)
			closed.Number = 8
			f.agg.Report(closed)

			ok := f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, Facts: []dashboard.Fact{closed}}, "o", "a")

			assert.Equal(t, !tc.refetch, ok)
		})
	}
}
