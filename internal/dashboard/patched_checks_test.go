package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const patchedRepo = "alrayyes/a"

const patchedHead = "abc1234"

// patchedBasis is the head the read was made against; the row's signature has
// moved on by the time a check is patched, so the tests ask with another.
var (
	patchedReadBasis = dashboard.CheckBasis{Head: patchedHead, Signature: "pending|0"}
	patchedNowBasis  = dashboard.CheckBasis{Head: patchedHead, Signature: "pending|1"}
)

func patchedRequired() *bool {
	r := true

	return &r
}

// patchedFixture is an aggregator whose clock the test moves, holding one read
// of a pull request's checks: build is running and lint is queued, both of run 11.
func patchedFixture(t *testing.T, forge dashboard.Forge) (*dashboard.Aggregator, *time.Time) {
	t.Helper()

	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	read := []dashboard.Check{
		{Name: "build", State: dashboard.CheckRunning, RunID: 11, RunAttempt: 1, JobID: 21, Required: patchedRequired()},
		{Name: "lint", State: dashboard.CheckQueued, RunID: 11, RunAttempt: 1, JobID: 22},
		{Name: "ci/status", State: dashboard.CheckSuccess, ReportedConclusion: "success"},
	}
	agg.KeepChecks(forge, patchedRepo, 7, patchedReadBasis, read, now)

	return agg, &now
}

func jobFact(name string, jobID int64, status dashboard.CheckStatus, conclusion string) dashboard.CheckFact {
	return dashboard.CheckFact{
		Forge: dashboard.ForgeGitHub, Repo: patchedRepo, Commit: patchedHead, Source: "workflow",
		Name: name, RunID: 11, Attempt: 1, JobID: jobID,
		Status: status, Conclusion: dashboard.CheckConclusion(conclusion),
	}
}

// deliver is a check delivery arriving one second on, as the webhook handler
// records it: the delivery first, then what it said.
func deliverChecks(agg *dashboard.Aggregator, now *time.Time, facts ...dashboard.CheckFact) {
	*now = now.Add(time.Second)
	agg.RecordCheckDelivery(dashboard.ForgeGitHub, patchedRepo, patchedHead)
	agg.RecordCheckFacts(facts)
}

func patchedList(agg *dashboard.Aggregator) (dashboard.KeptChecks, bool) {
	return agg.PatchedChecks(dashboard.ForgeGitHub, patchedRepo, 7, patchedNowBasis)
}

func patchedByName(checks []dashboard.Check, name string) dashboard.Check {
	for _, c := range checks {
		if c.Name == name {
			return c
		}
	}

	return dashboard.Check{}
}

func TestPatchedChecks_AFinishedCheckIsTheReadWithThatCheckMoved(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))

	got, ok := patchedList(agg)

	require.True(t, ok)
	build := patchedByName(got.Checks, "build")
	assert.Equal(t, dashboard.CheckSuccess, build.State)
	assert.Equal(t, "success", build.ReportedConclusion)
	assert.Equal(t, dashboard.CheckQueued, patchedByName(got.Checks, "lint").State, "a check no delivery named stays as read")
}

func TestPatchedChecks_KeepsWhatOnlyAReadKnows(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))

	got, _ := patchedList(agg)

	assert.Equal(t, patchedRequired(), patchedByName(got.Checks, "build").Required, "a delivery has no required flag, the read's stays")
}

func TestPatchedChecks_TakesTheTimesAndURLTheDeliverySaid(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	done := now.Add(time.Minute)
	fact := jobFact("build", 21, dashboard.CheckStatusCompleted, "failure")
	fact.CompletedAt, fact.URL = &done, "https://example.test/job/21"
	deliverChecks(agg, now, fact)

	got, _ := patchedList(agg)

	build := patchedByName(got.Checks, "build")
	assert.Equal(t, dashboard.CheckFailure, build.State)
	assert.True(t, done.Equal(*build.CompletedAt))
	assert.Equal(t, "https://example.test/job/21", build.URL)
}

func TestPatchedChecks_SeveralDeliveriesAreAllApplied(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))
	deliverChecks(agg, now, jobFact("lint", 22, dashboard.CheckStatusInProgress, ""))

	got, ok := patchedList(agg)

	require.True(t, ok)
	assert.Equal(t, dashboard.CheckSuccess, patchedByName(got.Checks, "build").State)
	assert.Equal(t, dashboard.CheckRunning, patchedByName(got.Checks, "lint").State)
	assert.Empty(t, patchedByName(got.Checks, "lint").ReportedConclusion, "a check that has not finished has no conclusion")
}

func TestPatchedChecks_AskedAgainAnswersTheSame(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))
	first, _ := patchedList(agg)

	second, ok := patchedList(agg)

	require.True(t, ok)
	assert.Equal(t, first.Checks, second.Checks)
}

func TestPatchedChecks_SaysWhenTheReadItIsBuiltOnBegan(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	readAt := *now
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))

	got, _ := patchedList(agg)

	assert.True(t, got.ReadAt.Equal(readAt))
}

func TestPatchedChecks_ADeliveryInTheInstantTheReadBeganCounts(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	agg.RecordCheckDelivery(dashboard.ForgeGitHub, patchedRepo, patchedHead)
	agg.RecordCheckFacts([]dashboard.CheckFact{jobFact("build", 21, dashboard.CheckStatusCompleted, "success")})
	_ = now

	got, ok := patchedList(agg)

	require.True(t, ok)
	assert.Equal(t, dashboard.CheckSuccess, patchedByName(got.Checks, "build").State, "it may be newer than the read")
}

func TestPatchedChecks_MissesWhenNothingWasDelivered(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	*now = now.Add(time.Second)

	_, ok := patchedList(agg)

	assert.False(t, ok, "a row that moved with no delivery is a delivery that never arrived")
}

func TestPatchedChecks_MissesWhenADeliveryLeftNoFact(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))
	*now = now.Add(time.Second)
	agg.RecordCheckDelivery(dashboard.ForgeGitHub, patchedRepo, patchedHead)

	_, ok := patchedList(agg)

	assert.False(t, ok, "the later delivery's facts are not held, so the copy may lack them")
}

func TestPatchedChecks_MissesWhenAFactNamesACheckTheReadLacks(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("deploy", 23, dashboard.CheckStatusQueued, ""))

	_, ok := patchedList(agg)

	assert.False(t, ok)
}

func TestPatchedChecks_MissesWhenAFactIsALaterAttempt(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	again := jobFact("build", 21, dashboard.CheckStatusCompleted, "success")
	again.Attempt = 2
	deliverChecks(agg, now, again)

	_, ok := patchedList(agg)

	assert.False(t, ok, "a rerun is a check the read has never listed")
}

func TestPatchedChecks_MissesWhenAFactIsBehindTheRead(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusQueued, ""))

	_, ok := patchedList(agg)

	assert.False(t, ok)
}

func TestPatchedChecks_MissesWhenAFactIsUngradable(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("lint", 22, dashboard.CheckStatus("exotic"), ""))

	_, ok := patchedList(agg)

	assert.False(t, ok)
}

func TestPatchedChecks_MissesForACheckTheReadSaidNothingReportedFor(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	read := []dashboard.Check{{Name: "build", State: dashboard.CheckQueued, NotReported: true}}
	agg.KeepChecks(dashboard.ForgeGitHub, patchedRepo, 7, patchedReadBasis, read, now)
	f := jobFact("build", 0, dashboard.CheckStatusInProgress, "")
	f.RunID, f.Attempt = 0, 0
	deliverChecks(agg, &now, f)

	_, ok := patchedList(agg)

	assert.False(t, ok, "a required check that had not reported has no job to move")
}

func TestPatchedChecks_IgnoresWhatWasDeliveredBeforeTheReadBegan(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	deliverChecks(agg, &now, jobFact("build", 21, dashboard.CheckStatusQueued, ""))
	now = now.Add(time.Second)
	agg.KeepChecks(dashboard.ForgeGitHub, patchedRepo, 7, patchedReadBasis, []dashboard.Check{
		{Name: "build", State: dashboard.CheckRunning, RunID: 11, RunAttempt: 1, JobID: 21},
	}, now)
	deliverChecks(agg, &now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))

	got, ok := patchedList(agg)

	require.True(t, ok, "the queued fact is older than the read, which already says running")
	assert.Equal(t, dashboard.CheckSuccess, patchedByName(got.Checks, "build").State)
}

func TestPatchedChecks_MissesForAnotherHead(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))

	_, ok := agg.PatchedChecks(dashboard.ForgeGitHub, patchedRepo, 7, dashboard.CheckBasis{Head: "def5678", Signature: "x"})

	assert.False(t, ok)
}

func TestPatchedChecks_AnswersToTheEndOfItsWindowAndNotAfter(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))
	*now = now.Add(9 * time.Minute)
	_, within := patchedList(agg)

	*now = now.Add(2 * time.Minute)
	_, past := patchedList(agg)

	assert.True(t, within)
	assert.False(t, past, "a list this old is read again whatever was delivered")
}

func TestPatchedChecks_MissesForAForgeWhoseChecksDontArriveByWebhook(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeForgejo)
	f := jobFact("build", 21, dashboard.CheckStatusCompleted, "success")
	f.Forge = dashboard.ForgeForgejo
	*now = now.Add(time.Second)
	agg.RecordCheckDelivery(dashboard.ForgeForgejo, patchedRepo, patchedHead)
	agg.RecordCheckFacts([]dashboard.CheckFact{f})

	_, ok := agg.PatchedChecks(dashboard.ForgeForgejo, patchedRepo, 7, patchedNowBasis)

	assert.False(t, ok)
}

func TestPatchedChecks_ARunTheReadListsDoesNotMakeAMiss(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	*now = now.Add(time.Second)
	agg.RecordRunDelivery(dashboard.ForgeGitHub, patchedRepo, patchedHead, 11)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))

	_, ok := patchedList(agg)

	assert.True(t, ok, "the run's own delivery adds no job the read lacks")
}

func TestPatchedChecks_ARunTheReadLacksIsAMiss(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))
	*now = now.Add(time.Second)
	agg.RecordRunDelivery(dashboard.ForgeGitHub, patchedRepo, patchedHead, 12)

	_, ok := patchedList(agg)

	assert.False(t, ok, "a run no check was sent for is a run the read has never listed")
}

func TestPatchedChecks_ARunDeliveryThatNamesNoRunIsAMiss(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))
	*now = now.Add(time.Second)
	agg.RecordCommitDelivery(dashboard.ForgeGitHub, patchedRepo, patchedHead)

	_, ok := patchedList(agg)

	assert.False(t, ok)
}

func TestPatchedChecks_MissesAfterTheListIsKeptAgain(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))
	*now = now.Add(time.Second)
	agg.KeepChecks(dashboard.ForgeGitHub, patchedRepo, 7, patchedNowBasis, []dashboard.Check{
		{Name: "build", State: dashboard.CheckSuccess, RunID: 11, RunAttempt: 1, JobID: 21},
	}, *now)

	_, ok := patchedList(agg)

	assert.False(t, ok, "a fresh read has had no delivery since, so the strict copy answers")
}

func TestPatchedChecks_AFactThatDisagreesWithAFinishedCheckIsAMiss(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	agg.KeepChecks(dashboard.ForgeGitHub, patchedRepo, 7, patchedReadBasis, []dashboard.Check{
		{Name: "build", State: dashboard.CheckFailure, ReportedConclusion: "failure", RunID: 11, RunAttempt: 1, JobID: 21},
	}, now)
	deliverChecks(agg, &now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))

	_, ok := patchedList(agg)

	assert.False(t, ok)
}

func TestPatchedChecks_AFactThatAgreesWithAFinishedCheckChangesNothing(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	agg.KeepChecks(dashboard.ForgeGitHub, patchedRepo, 7, patchedReadBasis, []dashboard.Check{
		{Name: "build", State: dashboard.CheckFailure, ReportedConclusion: "failure", RunID: 11, RunAttempt: 1, JobID: 21},
	}, now)
	deliverChecks(agg, &now, jobFact("build", 21, dashboard.CheckStatusCompleted, "failure"))

	got, ok := patchedList(agg)

	require.True(t, ok)
	assert.Equal(t, dashboard.CheckFailure, patchedByName(got.Checks, "build").State)
}

func TestPatchedChecks_AFactThatFitsTwoChecksIsAMiss(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))
	agg.KeepChecks(dashboard.ForgeGitHub, patchedRepo, 7, patchedReadBasis, []dashboard.Check{
		{Name: "build", State: dashboard.CheckRunning, RunID: 11, RunAttempt: 1, JobID: 21},
		{Name: "build", State: dashboard.CheckRunning, RunID: 11, RunAttempt: 1, JobID: 22},
	}, now)
	deliverChecks(agg, &now, jobFact("build", 0, dashboard.CheckStatusCompleted, "success"))

	_, ok := patchedList(agg)

	assert.False(t, ok, "which of the two moved is not said")
}

func TestPatchedChecks_FactsOfAnotherHeadAreNotApplied(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	other := jobFact("build", 21, dashboard.CheckStatusCompleted, "success")
	other.Commit = "def5678"
	*now = now.Add(time.Second)
	agg.RecordCheckDelivery(dashboard.ForgeGitHub, patchedRepo, "def5678")
	agg.RecordCheckFacts([]dashboard.CheckFact{other})

	_, ok := agg.PatchedChecks(dashboard.ForgeGitHub, patchedRepo, 7, dashboard.CheckBasis{Head: "def5678", Signature: "x"})

	assert.False(t, ok, "a copy of one head is never moved by another head's checks")
}
