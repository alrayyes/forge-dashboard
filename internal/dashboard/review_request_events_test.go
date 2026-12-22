package dashboard_test

import (
	"context"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type reviewRequestLog struct {
	mu  sync.Mutex
	got []dashboard.ReviewRequest
}

func (l *reviewRequestLog) RecordReviewRequest(_ context.Context, r dashboard.ReviewRequest) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.got = append(l.got, r)
}

func (l *reviewRequestLog) requests() []dashboard.ReviewRequest {
	l.mu.Lock()
	defer l.mu.Unlock()

	return append([]dashboard.ReviewRequest(nil), l.got...)
}

func reviewPR(number int, draft bool, reviewers ...string) dashboard.PullRequest {
	return dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: number, Title: "a title", Draft: draft,
		RequestedReviewerLogins: reviewers,
	}
}

// reviewBoard is a board that has finished its first refresh with prs on o/a.
func reviewBoard(t *testing.T, prs ...dashboard.PullRequest) (*dashboard.Aggregator, *fakeRepoRefresherSource, *reviewRequestLog) {
	t.Helper()
	src := newFakeRepoRefresherSource()
	src.setRepo("o/a", prs)
	log := &reviewRequestLog{}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithReviewRequestRecorder(log))
	agg.Refresh(t.Context())

	return agg, src, log
}

func refreshScoped(t *testing.T, agg *dashboard.Aggregator) {
	t.Helper()
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "a", "o/a"))
}

// A webhook that adds a reviewer to a pull request the board already knew says
// who was asked, once (#8043).
func TestAggregator_RefreshRepo_RecordsAReviewerAddedToAKnownPullRequest(t *testing.T) {
	t.Parallel()
	agg, src, log := reviewBoard(t, reviewPR(7, false))
	require.Empty(t, log.requests(), "the first read has nothing earlier to compare with")

	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, false, "ryan")})
	refreshScoped(t, agg)

	got := log.requests()
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.ForgeGitHub, got[0].Forge)
	assert.Equal(t, "o/a", got[0].Repo)
	assert.Equal(t, 7, got[0].Number)
	assert.Equal(t, "ryan", got[0].Reviewer)
	assert.False(t, got[0].At.IsZero())
}

// A request already on the board is not news on the next read.
func TestAggregator_RefreshRepo_RecordsNothingForARequestTheBoardAlreadyHad(t *testing.T) {
	t.Parallel()
	agg, _, log := reviewBoard(t, reviewPR(7, false, "ryan"))

	refreshScoped(t, agg)
	agg.Refresh(t.Context())

	assert.Empty(t, log.requests())
}

// A full refresh finds requests too, since a missed webhook still counts.
func TestAggregator_Refresh_RecordsAReviewerAddedSinceTheLastRead(t *testing.T) {
	t.Parallel()
	agg, src, log := reviewBoard(t, reviewPR(7, false, "bob"))

	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, false, "bob", "ryan")})
	agg.Refresh(t.Context())

	got := log.requests()
	require.Len(t, got, 1, "bob was asked before, so only ryan is new")
	assert.Equal(t, "ryan", got[0].Reviewer)
}

// A pull request opened with a reviewer already asked is a request.
func TestAggregator_RefreshRepo_RecordsAPullRequestOpenedWithAReviewer(t *testing.T) {
	t.Parallel()
	agg, src, log := reviewBoard(t, reviewPR(7, false))

	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, false), reviewPR(8, false, "ryan")})
	refreshScoped(t, agg)

	got := log.requests()
	require.Len(t, got, 1)
	assert.Equal(t, 8, got[0].Number)
}

// After a restart every request on the forge is new to the board. That is no
// reason to announce them all.
func TestAggregator_Refresh_FirstReadAnnouncesNothing(t *testing.T) {
	t.Parallel()
	_, _, log := reviewBoard(t, reviewPR(7, false, "ryan"), reviewPR(8, false, "ryan"))

	assert.Empty(t, log.requests())
}

// A draft isn't waiting on anyone: the request counts when it is marked ready.
func TestAggregator_RefreshRepo_ADraftMarkedReadyIsTheRequest(t *testing.T) {
	t.Parallel()
	agg, src, log := reviewBoard(t, reviewPR(7, true))

	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, true, "ryan")})
	refreshScoped(t, agg)
	require.Empty(t, log.requests(), "a draft that asks for review is not ready for it")

	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, false, "ryan")})
	refreshScoped(t, agg)

	got := log.requests()
	require.Len(t, got, 1)
	assert.Equal(t, "ryan", got[0].Reviewer)
}

// Asked, withdrawn, asked again: the second ask is a request of its own.
func TestAggregator_RefreshRepo_AReviewerAskedAgainIsAskedAgain(t *testing.T) {
	t.Parallel()
	agg, src, log := reviewBoard(t, reviewPR(7, false, "ryan"))

	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, false)})
	refreshScoped(t, agg)
	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, false, "Ryan")})
	refreshScoped(t, agg)

	got := log.requests()
	require.Len(t, got, 1)
	assert.Equal(t, "Ryan", got[0].Reviewer)
}

// Logins aren't case sensitive, so a login that only changed case is no news.
func TestAggregator_RefreshRepo_ALoginThatOnlyChangedCaseIsNoNews(t *testing.T) {
	t.Parallel()
	agg, src, log := reviewBoard(t, reviewPR(7, false, "ryan"))

	src.setRepo("o/a", []dashboard.PullRequest{reviewPR(7, false, "RYAN")})
	refreshScoped(t, agg)

	assert.Empty(t, log.requests())
}
