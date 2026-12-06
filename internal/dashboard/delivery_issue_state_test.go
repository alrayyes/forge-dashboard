package dashboard_test

import (
	"context"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// issueStateDelivery is one delivery that states kind of the issues numbers of
// repo, on forge.
func issueStateDelivery(forge dashboard.Forge, repo string, kind dashboard.FactKind, numbers ...int) dashboard.RepoChange {
	return stateDelivery(forge, repo, kind, numbers...)
}

// issueRepoSource is shownRepoSource with issue 1 listed, which the pull request
// of the same number shares a repository with.
func issueRepoSource() *forgettingSource {
	src := shownRepoSource()
	src.result.Issues = []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}}

	return src
}

// forgejoIssueSource is the same on the other forge.
func forgejoIssueSource() *forgettingSource {
	src := forgejoRepoSource()
	src.result.Issues = []dashboard.Issue{{Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: 1}}

	return src
}

// unlistIssues is what the next read says once issue 1 is closed.
func unlistIssues(src *forgettingSource) { src.result.Issues = nil }

// An issue a delivery says was closed or reopened is set against the next
// complete read of its repository: a closed one should no longer be listed, a
// reopened one should be. It shows nothing by itself.
func TestAggregator_Delivered_ComparesAnIssueStateWithTheNextRead(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		kind   dashboard.FactKind
		listed bool
		want   dashboard.FactComparisonCount
	}{
		"closed and no longer listed": {dashboard.FactIssueClosed, false, dashboard.FactComparisonCount{Agreed: 1}},
		"closed and still listed":     {dashboard.FactIssueClosed, true, dashboard.FactComparisonCount{Differed: 1}},
		"reopened and listed":         {dashboard.FactIssueReopened, true, dashboard.FactComparisonCount{Agreed: 1}},
		"reopened and not listed":     {dashboard.FactIssueReopened, false, dashboard.FactComparisonCount{Differed: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := issueRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())
			before := agg.Get()

			moved := agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", tc.kind, 1))

			assert.True(t, moved, "an unproven kind is fetched as before")
			assert.Equal(t, before.Issues, agg.Get().Issues, "nothing is shown from the delivery")
			assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, tc.kind), "nothing is compared before a read")

			if !tc.listed {
				unlistIssues(src)
			}
			agg.Refresh(t.Context())

			assert.Equal(t, tc.want, agg.FactComparisons(dashboard.ForgeGitHub, tc.kind))
		})
	}
}

// Forgejo's deliveries are counted on their own, and read against Forgejo's rows
// whatever the other forge lists.
func TestAggregator_Delivered_AnIssueStateOfEachForgeIsReadFromItsOwnRows(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		forge         dashboard.Forge
		other         dashboard.Forge
		closedOnGit   bool
		closedOnForge bool
		want          dashboard.FactComparisonCount
	}{
		"github closed, github unlisted, forgejo still lists":  {dashboard.ForgeGitHub, dashboard.ForgeForgejo, true, false, dashboard.FactComparisonCount{Agreed: 1}},
		"github closed, github still lists, forgejo unlisted":  {dashboard.ForgeGitHub, dashboard.ForgeForgejo, false, true, dashboard.FactComparisonCount{Differed: 1}},
		"forgejo closed, forgejo unlisted, github still lists": {dashboard.ForgeForgejo, dashboard.ForgeGitHub, false, true, dashboard.FactComparisonCount{Agreed: 1}},
		"forgejo closed, forgejo still lists, github unlisted": {dashboard.ForgeForgejo, dashboard.ForgeGitHub, true, false, dashboard.FactComparisonCount{Differed: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			github, forgejo := issueRepoSource(), forgejoIssueSource()
			agg := dashboard.NewAggregator([]dashboard.Source{github, forgejo})
			agg.Refresh(t.Context())

			agg.Delivered(issueStateDelivery(tc.forge, "o/r", dashboard.FactIssueClosed, 1))
			if tc.closedOnGit {
				unlistIssues(github)
			}
			if tc.closedOnForge {
				unlistIssues(forgejo)
			}
			agg.Refresh(t.Context())

			assert.Equal(t, tc.want, agg.FactComparisons(tc.forge, dashboard.FactIssueClosed))
			assert.Zero(t, agg.FactComparisons(tc.other, dashboard.FactIssueClosed), "the other forge sent nothing")
		})
	}
}

// A read lists one forge's issues. A row of another forge, repository or kind
// with the same number is not the issue the delivery names.
func TestAggregator_Delivered_AnIssueStateIsNotReadFromAnotherRow(t *testing.T) {
	t.Parallel()

	for name, row := range map[string]dashboard.Issue{
		"another forge":      {Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: 1},
		"another repository": {Forge: dashboard.ForgeGitHub, Repo: "o/s", Number: 1},
		"another number":     {Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 2},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := issueRepoSource()
			src.result.Issues = []dashboard.Issue{row}
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())

			agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
			agg.Refresh(t.Context())

			assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
		})
	}
}

// The pull request of the same number is not the issue, and the issue is not the
// pull request: each kind is read from its own rows.
func TestAggregator_Delivered_AnIssueStateIsNotReadFromAPullRequestRow(t *testing.T) {
	t.Parallel()

	src := shownRepoSource() // pull request 1 listed, no issues
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}

func TestAggregator_Delivered_APullRequestStateIsNotReadFromAnIssueRow(t *testing.T) {
	t.Parallel()

	src := issueRepoSource()
	unlist(src) // pull request 1 gone, issue 1 still listed
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// A pull request state and an issue state of one number are two statements, and
// the second does not replace or hide the first.
func TestAggregator_Delivered_AnIssueStateKeepsThePullRequestStateOfTheSameNumber(t *testing.T) {
	t.Parallel()

	src := issueRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	unlist(src)
	unlistIssues(src)

	change := stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1)
	change.Facts = append(change.Facts, dashboard.Fact{Kind: dashboard.FactIssueClosed, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1})
	agg.Delivered(change)
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}

// A forge delivers at least once, so a closing that was compared may come
// again. It is one delivery, and counts once.
func TestAggregator_Delivered_ACopyOfAComparedIssueStateIsNotCountedAgain(t *testing.T) {
	t.Parallel()

	src := issueRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	unlistIssues(src)

	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
	agg.Refresh(t.Context())
	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}

// A copy of a compared pull request state does not hide an issue's state of the
// same number.
func TestAggregator_Delivered_AComparedPullRequestStateDoesNotHideTheIssueOfTheSameNumber(t *testing.T) {
	t.Parallel()

	src := issueRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	unlist(src)
	unlistIssues(src)

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())
	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}

// An issue closed, reopened, then closed again is three states, each compared.
func TestAggregator_Delivered_AnIssueClosedReopenedAndClosedAgainIsComparedEachTime(t *testing.T) {
	t.Parallel()

	src := issueRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	listed := src.result.Issues

	for _, s := range []struct {
		kind   dashboard.FactKind
		listed bool
	}{
		{dashboard.FactIssueClosed, false},
		{dashboard.FactIssueReopened, true},
		{dashboard.FactIssueClosed, false},
	} {
		src.result.Issues = nil
		if s.listed {
			src.result.Issues = listed
		}
		agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", s.kind, 1))
		agg.Refresh(t.Context())
	}

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 2}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueReopened))
}

// A reopening still waiting for a read is newer than the closing compared before
// it, so a closing that follows is a new state and not a copy.
func TestAggregator_Delivered_AnIssueClosingAfterAWaitingReopeningIsNotTakenForACopy(t *testing.T) {
	t.Parallel()

	src := issueRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	unlistIssues(src)
	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
	agg.Refresh(t.Context())

	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueReopened, 1))
	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueReopened), "the reopening was replaced")
	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 2}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}

// Closed then reopened before a read is read as reopened, and the reverse.
func TestAggregator_Delivered_TheNewestStateOfAnIssueIsTheOneCompared(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		first, second dashboard.FactKind
		listed        bool
	}{
		"closed then reopened": {dashboard.FactIssueClosed, dashboard.FactIssueReopened, true},
		"reopened then closed": {dashboard.FactIssueReopened, dashboard.FactIssueClosed, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := issueRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())
			if !tc.listed {
				unlistIssues(src)
			}

			agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", tc.first, 1))
			agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", tc.second, 1))
			agg.Refresh(t.Context())

			assert.Equal(t, dashboard.FactComparisonCount{}, agg.FactComparisons(dashboard.ForgeGitHub, tc.first), "the older state is replaced")
			assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, tc.second))
		})
	}
}

// The state compared last is kept per forge, repository and number.
func TestAggregator_Delivered_AComparedIssueStateOfAnotherIssueDoesNotHideThisOne(t *testing.T) {
	t.Parallel()

	for name, other := range map[string]struct {
		forge  dashboard.Forge
		repo   string
		number int
		// github is how many of GitHub's deliveries are compared in all.
		github int
	}{
		"another number":     {dashboard.ForgeGitHub, "o/r", 2, 2},
		"another repository": {dashboard.ForgeGitHub, "o/s", 1, 2},
		"another forge":      {dashboard.ForgeForgejo, "o/r", 1, 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			github, forgejo := issueRepoSource(), forgejoIssueSource()
			github.result.Repos = append(github.result.Repos, dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: "o/s"})
			agg := dashboard.NewAggregator([]dashboard.Source{github, forgejo})
			agg.Refresh(t.Context())
			unlistIssues(github)
			unlistIssues(forgejo)

			agg.Delivered(issueStateDelivery(other.forge, other.repo, dashboard.FactIssueClosed, other.number))
			agg.Refresh(t.Context())
			agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
			agg.Refresh(t.Context())

			assert.Equal(t, dashboard.FactComparisonCount{Agreed: other.github}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed),
				"the delivery of o/r#1 is compared")
		})
	}
}

// One state is kept per issue, so a burst over distinct issues keeps one for
// each, up to what a class keeps.
func TestAggregator_Delivered_ABurstOfIssueStatesKeepsOneForEachIssueUpToTheLimit(t *testing.T) {
	t.Parallel()

	numbers := make([]int, 0, 1200)
	for n := 2; n < 1202; n++ {
		numbers = append(numbers, n)
	}
	agg := dashboard.NewAggregator([]dashboard.Source{issueRepoSource()})
	agg.Refresh(t.Context())

	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, numbers...))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1000}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}

// The class is its own: a burst of pull request states leaves a waiting issue
// state, and a burst of issue states leaves a waiting pull request state.
func TestAggregator_Delivered_ABurstOfOneStateClassKeepsTheOtherWaiting(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		burst, waiting dashboard.FactKind
	}{
		"pull request states do not evict an issue state": {dashboard.FactPullRequestClosed, dashboard.FactIssueClosed},
		"issue states do not evict a pull request state":  {dashboard.FactIssueClosed, dashboard.FactPullRequestClosed},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := issueRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())
			unlist(src)
			unlistIssues(src)
			numbers := make([]int, 0, 1200)
			for n := 2; n < 1202; n++ {
				numbers = append(numbers, n)
			}

			agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", tc.waiting, 1))
			agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", tc.burst, numbers...))
			agg.Refresh(t.Context())

			assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, tc.waiting))
		})
	}
}

// What was compared is kept per class too: after a burst of the other class has
// been compared, a copy of the state compared first is still counted once.
func TestAggregator_Delivered_ABurstOfOneStateClassComparedKeepsTheOtherNotCountedTwice(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		burst, first dashboard.FactKind
	}{
		"issue states do not make a pull request state count twice":  {dashboard.FactIssueClosed, dashboard.FactPullRequestClosed},
		"pull request states do not make an issue state count twice": {dashboard.FactPullRequestClosed, dashboard.FactIssueClosed},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := issueRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())
			unlist(src)
			unlistIssues(src)
			numbers := make([]int, 0, 1100)
			for n := 2; n < 1102; n++ {
				numbers = append(numbers, n)
			}

			agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", tc.first, 1))
			agg.Refresh(t.Context())
			agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", tc.burst, numbers...))
			agg.Refresh(t.Context())
			agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", tc.first, 1))
			agg.Refresh(t.Context())

			assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, tc.first))
		})
	}
}

// A burst of issue states does not push a review out of what is waiting.
func TestAggregator_Delivered_ABurstOfIssueStatesKeepsAWaitingReview(t *testing.T) {
	t.Parallel()

	src := issueRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	src.result.PullRequests[0].Review = &dashboard.ReviewState{Decision: dashboard.ReviewRequired}
	facts := []dashboard.Fact{{
		Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1,
		Verdict: dashboard.VerdictApproved, At: 1,
	}}
	for n := 2; n < 1200; n++ {
		facts = append(facts, dashboard.Fact{Kind: dashboard.FactIssueClosed, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: n})
	}

	agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main", Facts: facts})
	agg.Refresh(t.Context())

	reviews := agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactReview)
	assert.Equal(t, 1, reviews.Agreed+reviews.Differed)
}

// A delivery that names no issue states nothing to compare.
func TestAggregator_Delivered_AnIssueStateWithNoNumberIsNotCompared(t *testing.T) {
	t.Parallel()

	agg := dashboard.NewAggregator([]dashboard.Source{issueRepoSource()})
	agg.Refresh(t.Context())

	agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
		Facts: []dashboard.Fact{{Kind: dashboard.FactIssueClosed, Forge: dashboard.ForgeGitHub, Repo: "o/r"}},
	})
	agg.Refresh(t.Context())

	assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}

// A change to an issue says nothing of whether it is open, so it is not a state.
func TestAggregator_Delivered_AnIssueEditIsNotCompared(t *testing.T) {
	t.Parallel()

	src := issueRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueChanged, 1))
	agg.Refresh(t.Context())

	assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueChanged))
}

// A read that could not list the repository's issues says nothing of an issue,
// so the state waits for one that did. The pull requests failing is another
// matter: it does not hold an issue back.
func TestAggregator_Delivered_AnIssueStateWaitsForAReadThatListedTheIssues(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		failed   dashboard.FailedRepo
		compared bool
	}{
		"issues failed":        {dashboard.FailedRepo{FullName: "o/r", Issues: true}, false},
		"pull requests failed": {dashboard.FailedRepo{FullName: "o/r", PullRequests: true}, true},
		"branch failed":        {dashboard.FailedRepo{FullName: "o/r", MainBranch: true}, true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := issueRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())
			agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
			unlistIssues(src)
			src.result.FailedRepos = []dashboard.FailedRepo{tc.failed}

			agg.Refresh(t.Context())

			want := dashboard.FactComparisonCount{}
			if tc.compared {
				want = dashboard.FactComparisonCount{Agreed: 1}
			}
			assert.Equal(t, want, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))

			if !tc.compared {
				src.result.FailedRepos = nil
				agg.Refresh(t.Context())
				assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed),
					"the next read that listed them compares it")
			}
		})
	}
}

// A repository a read skipped as unchanged was not listed again, so it says
// nothing of an issue.
func TestAggregator_Delivered_AnIssueStateWaitsForAReadThatDidNotSkipTheRepository(t *testing.T) {
	t.Parallel()

	src := issueRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
	unlistIssues(src)
	src.result.Unchanged = []string{"o/r"}

	agg.Refresh(t.Context())

	assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}

// A scoped read of the repository compares a state too, with the issues that
// read lists.
func TestAggregator_Delivered_AScopedReadComparesAnIssueState(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		listed bool
		want   dashboard.FactComparisonCount
	}{
		"no longer listed": {false, dashboard.FactComparisonCount{Agreed: 1}},
		"still listed":     {true, dashboard.FactComparisonCount{Differed: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := newFakeRepoRefresherSource()
			src.setRepo("o/r", nil)
			src.issues["o/r"] = []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}}
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())
			agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
			if !tc.listed {
				src.issues["o/r"] = nil
			}

			require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "r", "o/r"))

			assert.Equal(t, tc.want, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
		})
	}
}

// The delivery handler reports a closing to the board, which takes the row off
// at once, and then asks whether the delivery moves anything. The comparison is
// a separate record of the same delivery.
func TestAggregator_Delivered_ComparesTheIssueStateTheSettlePathAlreadyActedOn(t *testing.T) {
	t.Parallel()

	src := issueRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	change := issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1)

	agg.Report(change.Facts[0])
	agg.Delivered(change)
	require.Empty(t, agg.Get().Issues, "the settle path takes the row off at once")
	unlistIssues(src)
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}

// Another repository's issues failing says nothing of this one's.
func TestAggregator_Delivered_AnotherRepositorysFailedIssuesDoNotHoldAnIssueStateBack(t *testing.T) {
	t.Parallel()

	src := issueRepoSource()
	src.result.Repos = append(src.result.Repos, dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: "o/s"})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
	unlistIssues(src)
	src.result.FailedRepos = []dashboard.FailedRepo{{FullName: "o/s", Issues: true}}

	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}

// partlyReadSource is a repo refresher whose full read can be made to skip the
// repository's issues as unchanged while its pull requests fail.
type partlyReadSource struct {
	*fakeRepoRefresherSource
	mu       sync.Mutex
	skipping bool
}

func (s *partlyReadSource) skip() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.skipping = true
}

func (s *partlyReadSource) Fetch(ctx context.Context) dashboard.Result {
	result := s.fakeRepoRefresherSource.Fetch(ctx)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.skipping {
		result.Unchanged = []string{"o/r"}
		result.FailedRepos = []dashboard.FailedRepo{{FullName: "o/r", PullRequests: true}}
	}

	return result
}

// A full read newer than a scoped one can shut the scoped read's issues part
// without comparing the issue itself, as here, where it skips the repository
// as unchanged. The scoped read then holds the board's rows, not its own
// listing, and those still list the issue, so it must not compare.
func TestAggregator_Delivered_AScopedReadWhoseIssuesAFullReadShutDoesNotCompare(t *testing.T) {
	t.Parallel()

	fake := newFakeRepoRefresherSource()
	fake.setRepo("o/r", nil)
	fake.issues["o/r"] = []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}}
	src := &partlyReadSource{fakeRepoRefresherSource: fake}
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
	fake.mu.Lock()
	fake.issues["o/r"] = nil
	fake.mu.Unlock()
	began, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	fake.onFetchRepo = func(string) {
		close(began)
		<-release
	}
	go func() {
		defer close(done)
		agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "r", "o/r")
	}()
	<-began
	src.skip()
	agg.Refresh(t.Context())

	close(release)
	<-done

	assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}

// A scoped read that began before the delivery was made may have listed the
// issue before it closed, so it is not compared.
func TestAggregator_Delivered_AScopedReadBegunBeforeAnIssueStateIsNotCompared(t *testing.T) {
	t.Parallel()

	src := newFakeRepoRefresherSource()
	src.setRepo("o/r", nil)
	src.issues["o/r"] = []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}}
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	began, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	src.onFetchRepo = func(string) {
		close(began)
		<-release
	}
	go func() {
		defer close(done)
		agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "r", "o/r")
	}()
	<-began

	agg.Delivered(issueStateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactIssueClosed, 1))
	close(release)
	<-done

	assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactIssueClosed))
}
