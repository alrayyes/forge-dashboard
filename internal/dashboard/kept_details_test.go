package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

const detailsRepo = "alrayyes/a"

// detailsRead is when the read the fixture keeps was saved.
var detailsRead = time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC)

// detailsFixture is an aggregator whose clock the test moves, holding one read
// of pull request 7 of a GitHub repository that began at the start of the clock.
func detailsFixture(t *testing.T) (*dashboard.Aggregator, *time.Time) {
	t.Helper()

	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	agg.KeepDetails(dashboard.ForgeGitHub, detailsRepo, 7, now, detailsRead)

	return agg, &now
}

func deliver(agg *dashboard.Aggregator, c dashboard.RepoChange) {
	c.Forge, c.Repo = dashboard.ForgeGitHub, detailsRepo
	agg.Delivered(c)
}

func TestDetailsCurrent_WithinTheWindowWhenNothingWasDelivered(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(30 * time.Second)

	assert.True(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_NotWhenNothingWasRead(t *testing.T) {
	t.Parallel()

	agg, _ := detailsFixture(t)

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 8, detailsRead))
}

func TestDetailsCurrent_NotAfterAMinute(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(time.Minute)

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_NotOnForgejo(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	agg.KeepDetails(dashboard.ForgeForgejo, detailsRepo, 7, now, detailsRead)

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeForgejo, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_NotAfterACommentForTheRow(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(5 * time.Second)
	deliver(agg, dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: dashboard.FactComment, Forge: dashboard.ForgeGitHub, Repo: detailsRepo, Number: 7}}})

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_NotAfterAReviewForTheRow(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(5 * time.Second)
	deliver(agg, dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: detailsRepo, Number: 7}}})

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_NotAfterALabelChangeForTheRow(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(5 * time.Second)
	deliver(agg, dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: dashboard.FactPullRequestLabels, Forge: dashboard.ForgeGitHub, Repo: detailsRepo, Number: 7}}})

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_NotAfterADeliveryInTheSameInstant(t *testing.T) {
	t.Parallel()

	agg, _ := detailsFixture(t)
	deliver(agg, dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: dashboard.FactComment, Forge: dashboard.ForgeGitHub, Repo: detailsRepo, Number: 7}}})

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_StillAfterACommentForAnotherRow(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(5 * time.Second)
	deliver(agg, dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: dashboard.FactComment, Forge: dashboard.ForgeGitHub, Repo: detailsRepo, Number: 8}}})

	assert.True(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_StillAfterACheckDelivery(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(5 * time.Second)
	deliver(agg, dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: dashboard.FactCheck, Forge: dashboard.ForgeGitHub, Repo: detailsRepo, Commit: "abc"}}})

	assert.True(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_NotAfterAChangeNoRowCanBeTiedTo(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(5 * time.Second)
	deliver(agg, dashboard.RepoChange{Unfiltered: true, Facts: []dashboard.Fact{{Kind: dashboard.FactComment, Forge: dashboard.ForgeGitHub, Repo: detailsRepo}}})

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_NotAfterAnUnfilteredDelivery(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(5 * time.Second)
	deliver(agg, dashboard.RepoChange{Unfiltered: true})

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_NotAfterARelistedDelivery(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(5 * time.Second)
	deliver(agg, dashboard.RepoChange{Relisted: true})

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_NotAfterADoubtedRepo(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(5 * time.Second)
	agg.RecordDetailsDoubt(dashboard.ForgeGitHub, detailsRepo)

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestDetailsCurrent_AgainAfterAFreshReadFollowingADelivery(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(5 * time.Second)
	deliver(agg, dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: dashboard.FactComment, Forge: dashboard.ForgeGitHub, Repo: detailsRepo, Number: 7}}})
	*now = now.Add(5 * time.Second)
	agg.KeepDetails(dashboard.ForgeGitHub, detailsRepo, 7, *now, *now)

	assert.True(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, *now))
}

// A cached request loads the body saved by the first read, a comment arrives, a
// second read begins after it and is saved, and only then is the first body
// asked about. Its start is not the second read's, so it is not current.
func TestDetailsCurrent_NotForABodyAnotherReadReplacedAfterItWasLoaded(t *testing.T) {
	t.Parallel()

	agg, now := detailsFixture(t)
	*now = now.Add(5 * time.Second)
	deliver(agg, dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: dashboard.FactComment, Forge: dashboard.ForgeGitHub, Repo: detailsRepo, Number: 7}}})
	*now = now.Add(5 * time.Second)
	agg.KeepDetails(dashboard.ForgeGitHub, detailsRepo, 7, *now, *now)

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}

func TestKeepDetails_HoldsAtMostSixtyFour(t *testing.T) {
	t.Parallel()

	agg, _ := detailsFixture(t)
	for n := 100; n < 200; n++ {
		agg.KeepDetails(dashboard.ForgeGitHub, detailsRepo, n, time.Date(2026, 12, 9, 9, 0, 1, 0, time.UTC).Add(time.Duration(n)*time.Millisecond), detailsRead)
	}

	assert.False(t, agg.DetailsCurrent(dashboard.ForgeGitHub, detailsRepo, 7, detailsRead))
}
