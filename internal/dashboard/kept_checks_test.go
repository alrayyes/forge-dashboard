package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const keptRepo = "alrayyes/a"

var keptBasis = dashboard.CheckBasis{Head: "abc1234", Signature: "success|1"}

var keptRead = []dashboard.Check{{Name: "build", State: dashboard.CheckSuccess}}

// keptFixture is an aggregator whose clock the test moves, holding one read of
// the pull request's checks made at the start of the clock.
func keptFixture(t *testing.T) (*dashboard.Aggregator, *time.Time) {
	t.Helper()

	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	agg.KeepChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis, keptRead, now)

	return agg, &now
}

func TestKeptChecks_AnswersWithinTheWindowWhenNothingWasDelivered(t *testing.T) {
	t.Parallel()

	agg, now := keptFixture(t)
	*now = now.Add(30 * time.Second)

	_, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis)

	assert.True(t, ok)
}

func TestKeptChecks_IsTheListThatWasRead(t *testing.T) {
	t.Parallel()

	agg, _ := keptFixture(t)

	kept, _ := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis)

	assert.Equal(t, keptRead, kept.Checks)
}

func TestKeptChecks_SaysWhenItWasRead(t *testing.T) {
	t.Parallel()

	agg, now := keptFixture(t)
	readAt := *now
	*now = now.Add(10 * time.Second)

	kept, _ := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis)

	assert.True(t, kept.ReadAt.Equal(readAt))
}

func TestKeptChecks_MissesPastTheWindow(t *testing.T) {
	t.Parallel()

	agg, now := keptFixture(t)
	*now = now.Add(2 * time.Minute)

	_, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis)

	assert.False(t, ok)
}

func TestKeptChecks_MissesAfterACheckDeliveryForTheHead(t *testing.T) {
	t.Parallel()

	agg, now := keptFixture(t)
	*now = now.Add(time.Second)
	agg.RecordCheckDelivery(dashboard.ForgeGitHub, keptRepo, keptBasis.Head)

	_, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis)

	assert.False(t, ok)
}

func TestKeptChecks_MissesAfterAWorkflowRunDeliveryForTheHead(t *testing.T) {
	t.Parallel()

	agg, now := keptFixture(t)
	*now = now.Add(time.Second)
	agg.RecordCommitDelivery(dashboard.ForgeGitHub, keptRepo, keptBasis.Head)

	_, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis)

	assert.False(t, ok)
}

func TestKeptChecks_MissesForADeliveryAtTheSecondTheReadBegan(t *testing.T) {
	t.Parallel()

	agg, _ := keptFixture(t)
	agg.RecordCheckDelivery(dashboard.ForgeGitHub, keptRepo, keptBasis.Head)

	_, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis)

	assert.False(t, ok)
}

func TestKeptChecks_StaysAfterADeliveryForAnotherCommit(t *testing.T) {
	t.Parallel()

	agg, now := keptFixture(t)
	*now = now.Add(time.Second)
	agg.RecordCheckDelivery(dashboard.ForgeGitHub, keptRepo, "def5678")

	_, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis)

	assert.True(t, ok)
}

func TestKeptChecks_StaysAfterADeliveryThatCameBeforeTheRead(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	agg.RecordCheckDelivery(dashboard.ForgeGitHub, keptRepo, keptBasis.Head)
	now = now.Add(time.Second)
	agg.KeepChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis, keptRead, now)

	_, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis)

	assert.True(t, ok)
}

func TestKeptChecks_MissesWhenTheHeadMoved(t *testing.T) {
	t.Parallel()

	agg, _ := keptFixture(t)

	_, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, dashboard.CheckBasis{Head: "def5678", Signature: keptBasis.Signature})

	assert.False(t, ok)
}

func TestKeptChecks_MissesWhenTheRowMoved(t *testing.T) {
	t.Parallel()

	agg, _ := keptFixture(t)

	_, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, dashboard.CheckBasis{Head: keptBasis.Head, Signature: "failure|2"})

	assert.False(t, ok)
}

func TestKeptChecks_MissesForAnotherPullRequest(t *testing.T) {
	t.Parallel()

	agg, _ := keptFixture(t)

	_, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 8, keptBasis)

	assert.False(t, ok)
}

func TestKeptChecks_MissesForAnotherForge(t *testing.T) {
	t.Parallel()

	agg, _ := keptFixture(t)

	_, ok := agg.KeptChecks(dashboard.ForgeForgejo, keptRepo, 7, keptBasis)

	assert.False(t, ok)
}

func TestKeptChecks_KeepsNothingForAnUnknownHead(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	none := dashboard.CheckBasis{Signature: "x"}
	agg.KeepChecks(dashboard.ForgeGitHub, keptRepo, 7, none, keptRead, now)

	_, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, none)

	assert.False(t, ok)
}

func TestKeptChecks_ACopyHandedOutCannotChangeTheKeptOne(t *testing.T) {
	t.Parallel()

	agg, _ := keptFixture(t)
	first, ok := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis)
	require.True(t, ok)
	first.Checks[0].Name = "changed"

	again, _ := agg.KeptChecks(dashboard.ForgeGitHub, keptRepo, 7, keptBasis)

	assert.Equal(t, "build", again.Checks[0].Name)
}

// keepSixtyFiveReads keeps one read for each of pull requests 1 to 65, the
// first read the oldest, all inside the window.
func keepSixtyFiveReads(t *testing.T) *dashboard.Aggregator {
	t.Helper()

	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	for n := 1; n <= 65; n++ {
		began := now.Add(-time.Duration(66-n) * 10 * time.Millisecond)
		agg.KeepChecks(dashboard.ForgeGitHub, keptRepo, n, keptBasis, keptRead, began)
	}

	return agg
}

func TestKeptChecks_KeepsAtMostSixtyFourAndDropsTheOldestRead(t *testing.T) {
	t.Parallel()

	_, ok := keepSixtyFiveReads(t).KeptChecks(dashboard.ForgeGitHub, keptRepo, 1, keptBasis)

	assert.False(t, ok)
}

func TestKeptChecks_KeepsTheSixtyFourNewestReads(t *testing.T) {
	t.Parallel()

	_, ok := keepSixtyFiveReads(t).KeptChecks(dashboard.ForgeGitHub, keptRepo, 2, keptBasis)

	assert.True(t, ok)
}

func TestKeptChecks_MissesForAForgeWhoseChecksDoNotArriveByWebhook(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	agg.KeepChecks(dashboard.ForgeForgejo, keptRepo, 7, keptBasis, keptRead, now)

	_, ok := agg.KeptChecks(dashboard.ForgeForgejo, keptRepo, 7, keptBasis)

	assert.False(t, ok)
}

// A run delivery must not read as a check delivery, or the CI poll would wait
// for check events that never come for a held or failed-to-start run.
func TestRecordCommitDelivery_IsNotACheckDelivery(t *testing.T) {
	t.Parallel()

	agg, _ := keptFixture(t)
	agg.RecordCommitDelivery(dashboard.ForgeGitHub, keptRepo, keptBasis.Head)

	_, seen := agg.LastCheckDelivery(dashboard.ForgeGitHub, keptRepo, keptBasis.Head)

	assert.False(t, seen)
}
