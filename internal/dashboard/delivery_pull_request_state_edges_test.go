package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// stateDelivery is one delivery that states kind of the pull request number of
// repo, on forge.
func stateDelivery(forge dashboard.Forge, repo string, kind dashboard.FactKind, numbers ...int) dashboard.RepoChange {
	c := dashboard.RepoChange{Forge: forge, Repo: repo, DefaultBranch: "main"}
	for _, n := range numbers {
		c.Facts = append(c.Facts, dashboard.Fact{Kind: kind, Forge: forge, Repo: repo, Number: n})
	}

	return c
}

// forgejoRepoSource is shownRepoSource on the other forge.
func forgejoRepoSource() *forgettingSource {
	src := shownRepoSource()
	src.result.Health.Forge = dashboard.ForgeForgejo
	src.result.Repos[0].Forge = dashboard.ForgeForgejo
	src.result.PullRequests[0].Forge = dashboard.ForgeForgejo
	src.result.MainBranches[0].Forge = dashboard.ForgeForgejo

	return src
}

// unlist is what the next read says once pull request 1 is closed.
func unlist(src *forgettingSource) { src.result.PullRequests = nil }

// A forge delivers at least once, so a closing that was compared may come
// again. It is one delivery, and counts once.
func TestAggregator_Delivered_ACopyOfAComparedPullRequestStateIsNotCountedAgain(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	unlist(src)

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())
	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// A merge says what a close does, so the copy a forge sends of one as the other
// is not a new state either.
func TestAggregator_Delivered_AMergeAfterAComparedCloseSaysNothingNew(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	unlist(src)

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())
	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestMerged, 1))
	agg.Refresh(t.Context())

	assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestMerged))
}

// A pull request closed and then reopened is two states, each compared.
func TestAggregator_Delivered_AReopeningAfterAComparedCloseIsCompared(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	listed := src.result.PullRequests
	unlist(src)

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())
	src.result.PullRequests = listed
	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestReopened, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestReopened))
}

// Closed, reopened, then closed again is three states: only the last compared
// one is remembered, so the second closing is not taken for a copy of the first.
func TestAggregator_Delivered_ClosingAgainAfterAComparedReopeningIsCompared(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	listed := src.result.PullRequests
	steps := []struct {
		kind   dashboard.FactKind
		listed bool
	}{
		{dashboard.FactPullRequestClosed, false},
		{dashboard.FactPullRequestReopened, true},
		{dashboard.FactPullRequestClosed, false},
	}

	for _, s := range steps {
		src.result.PullRequests = nil
		if s.listed {
			src.result.PullRequests = listed
		}
		agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", s.kind, 1))
		agg.Refresh(t.Context())
	}

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 2}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// A reopening that is still waiting for a read is newer than the closing
// compared before it, so a closing that follows is a new state and not a copy.
func TestAggregator_Delivered_AClosingAfterAWaitingReopeningIsNotTakenForACopy(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	unlist(src)
	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestReopened, 1))
	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestReopened), "the reopening was replaced")
	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 2}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// Another pull request of the repository, compared before, is not the same one.
func TestAggregator_Delivered_AComparedStateOfAnotherPullRequestDoesNotHideThisOne(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	unlist(src)

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())
	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 2))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 2}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// The same number in another repository of the same forge is another pull
// request.
func TestAggregator_Delivered_AComparedStateOfAnotherRepositoryDoesNotHideThisOne(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	src.result.Repos = append(src.result.Repos, dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: "o/s"})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	unlist(src)

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())
	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/s", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 2}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// The same number and repository on the other forge is another pull request.
func TestAggregator_Delivered_AComparedStateOfAnotherForgeDoesNotHideThisOne(t *testing.T) {
	t.Parallel()

	github, forgejo := shownRepoSource(), forgejoRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{github, forgejo})
	agg.Refresh(t.Context())
	unlist(github)
	unlist(forgejo)

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())
	agg.Delivered(stateDelivery(dashboard.ForgeForgejo, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeForgejo, dashboard.FactPullRequestClosed))
}

// A read lists one forge's pull requests. A row of another forge with the same
// repository and number is not the pull request the delivery names.
func TestAggregator_Delivered_AStateIsNotReadFromAnotherForgesRow(t *testing.T) {
	t.Parallel()

	src := forgejoRepoSource()
	src.result.PullRequests[0].Forge = dashboard.ForgeGitHub
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	agg.Delivered(stateDelivery(dashboard.ForgeForgejo, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeForgejo, dashboard.FactPullRequestClosed))
}

// A row of another repository with the same number is not the pull request
// either.
func TestAggregator_Delivered_AStateIsNotReadFromAnotherRepositorysRow(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	src.result.PullRequests[0].Repo = "o/s"
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// One state is kept per pull request, so a burst over distinct pull requests
// keeps one for each, up to what a class keeps.
func TestAggregator_Delivered_ABurstOfStatesKeepsOneForEachPullRequestUpToTheLimit(t *testing.T) {
	t.Parallel()

	numbers := make([]int, 0, 1200)
	for n := 2; n < 1202; n++ {
		numbers = append(numbers, n)
	}
	agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
	agg.Refresh(t.Context())

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, numbers...))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1000}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// The same number in two repositories is two pull requests, and both are kept.
func TestAggregator_Delivered_TheSameNumberInTwoRepositoriesIsKeptTwice(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	src.result.Repos = append(src.result.Repos, dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: "o/s"})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 7))
	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/s", dashboard.FactPullRequestClosed, 7))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 2}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// The same number on two forges is two pull requests, and both are kept.
func TestAggregator_Delivered_TheSameNumberOnTwoForgesIsKeptTwice(t *testing.T) {
	t.Parallel()

	agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource(), forgejoRepoSource()})
	agg.Refresh(t.Context())

	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 7))
	agg.Delivered(stateDelivery(dashboard.ForgeForgejo, "o/r", dashboard.FactPullRequestClosed, 7))
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// A review waiting on the pull request that was closed is another fact: the
// state replaces only an earlier state.
func TestAggregator_Delivered_AStateKeepsTheReviewWaitingOnTheSamePullRequest(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	src.result.PullRequests[0].Review = &dashboard.ReviewState{Decision: dashboard.ReviewRequired}
	change := stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1)
	change.Facts = append([]dashboard.Fact{{
		Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1,
		Verdict: dashboard.VerdictApproved, At: 1,
	}}, change.Facts...)

	agg.Delivered(change)
	agg.Refresh(t.Context())

	reviews := agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactReview)
	assert.Equal(t, 1, reviews.Agreed+reviews.Differed)
}

// A comment waiting on the same pull request is kept too.
func TestAggregator_Delivered_AStateKeepsTheCommentWaitingOnTheSamePullRequest(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	commented := time.Unix(5, 0)
	src.result.PullRequests[0].LastCommentAt = &commented
	change := stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1)
	change.Facts = append([]dashboard.Fact{{
		Kind: dashboard.FactComment, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1, At: 1,
	}}, change.Facts...)

	agg.Delivered(change)
	agg.Refresh(t.Context())

	comments := agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactComment)
	assert.Equal(t, 1, comments.Agreed+comments.Differed)
}

// A pull request closed and then reopened before a read is read as reopened.
func TestAggregator_Delivered_TheNewestStateOfAPullRequestIsTheOneCompared(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		first, second dashboard.FactKind
		listed        bool
	}{
		"closed then reopened": {dashboard.FactPullRequestClosed, dashboard.FactPullRequestReopened, true},
		"reopened then closed": {dashboard.FactPullRequestReopened, dashboard.FactPullRequestClosed, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := shownRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())
			if !tc.listed {
				unlist(src)
			}

			agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", tc.first, 1))
			agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", tc.second, 1))
			agg.Refresh(t.Context())

			assert.Equal(t, dashboard.FactComparisonCount{}, agg.FactComparisons(dashboard.ForgeGitHub, tc.first), "the older state is replaced")
			assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, tc.second))
		})
	}
}

// A scoped read of the repository compares a state too, with the pull requests
// that read lists.
func TestAggregator_Delivered_AScopedReadComparesAPullRequestState(t *testing.T) {
	t.Parallel()

	src := newFakeRepoRefresherSource()
	src.setRepo("o/r", []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	agg.Delivered(stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestClosed, 1))
	src.setRepo("o/r", nil)

	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "r", "o/r"))

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// The delivery handler reports a closing to the board, which takes the row off
// at once, and then asks whether the delivery moves anything. The comparison is
// a separate record of the same delivery: it shows nothing of its own, and the
// hold on the row ends once a read stops listing it.
func TestAggregator_Delivered_ComparesTheStateTheSettlePathAlreadyActedOn(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	change := stateDelivery(dashboard.ForgeGitHub, "o/r", dashboard.FactPullRequestMerged, 1)

	agg.Report(change.Facts[0])
	agg.Delivered(change)
	require.Empty(t, agg.Get().PullRequests, "the settle path takes the row off at once")
	unlist(src)
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestMerged))
}
