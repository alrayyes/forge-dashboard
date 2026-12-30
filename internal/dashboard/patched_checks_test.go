package dashboard_test

import (
	"fmt"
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

// A waiting job may be a deployment review or a wait timer, which only a read
// of the run's deployments tells apart.
func TestPatchedChecks_MissesWhenAJobStartsWaiting(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("lint", 22, dashboard.CheckStatusWaiting, ""))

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

func TestPatchedChecks_PinsTheEdgeOfItsWindow(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	start := *now
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))
	*now = start.Add(10*time.Minute - time.Second)
	_, before := patchedList(agg)

	*now = start.Add(10 * time.Minute)
	_, at := patchedList(agg)

	assert.True(t, before, "a second inside the window is still good")
	assert.False(t, at, "the window is over when the read is ten minutes old")
}

func TestPatchedChecks_FactsOfAnotherRepoOrCommitAreNotApplied(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	elsewhere := jobFact("build", 21, dashboard.CheckStatusCompleted, "success")
	elsewhere.Repo = "alrayyes/other"
	another := jobFact("build", 21, dashboard.CheckStatusCompleted, "failure")
	another.Commit = "def5678"
	deliverChecks(agg, now, jobFact("lint", 22, dashboard.CheckStatusInProgress, ""), elsewhere, another)

	got, ok := patchedList(agg)

	require.True(t, ok)
	assert.Equal(t, dashboard.CheckRunning, patchedByName(got.Checks, "build").State,
		"the same check name in another repo or at another commit says nothing of this one")
	assert.Equal(t, dashboard.CheckRunning, patchedByName(got.Checks, "lint").State)
}

func TestPatchedChecks_AskingDoesNotChangeTheKeptCopy(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))
	first, ok := patchedList(agg)
	require.True(t, ok)
	first.Checks[0].Name = "changed by the caller"
	first.Checks[1].State = dashboard.CheckFailure

	second, ok := patchedList(agg)

	require.True(t, ok, "the caller's edits are not in the copy the next ask gets")
	assert.Equal(t, "build", second.Checks[0].Name)
	assert.Equal(t, dashboard.CheckQueued, patchedByName(second.Checks, "lint").State)
}

// fillLedger records n finished facts of another repo, one a second apart from
// the clock's reading, which pushes the oldest facts out once the ledger is full.
func fillLedger(agg *dashboard.Aggregator, now *time.Time, n int) {
	for i := range n {
		f := jobFact(fmt.Sprintf("filler-%d", i), int64(1000+i), dashboard.CheckStatusCompleted, "success")
		f.Repo = "alrayyes/filler"
		agg.RecordCheckFacts([]dashboard.CheckFact{f})
		*now = now.Add(time.Millisecond)
	}
}

func TestPatchedChecks_AFactDroppedForRoomSinceTheReadIsAMiss(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))
	deliverChecks(agg, now, jobFact("lint", 22, dashboard.CheckStatusInProgress, ""))

	// One too many facts: the oldest, the build's, is dropped. The lint's stays,
	// so the facts held look complete and only the ledger knows they aren't.
	fillLedger(agg, now, 1999)
	_, ok := patchedList(agg)

	assert.False(t, ok, "the build's fact was dropped, so the list can't be shown complete")
}

func TestPatchedChecks_AFactDroppedBeforeTheReadDoesNotMatter(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	start := *now
	*now = start.Add(-time.Hour)
	fillLedger(agg, now, 2001)
	*now = start.Add(time.Minute)
	agg.KeepChecks(dashboard.ForgeGitHub, patchedRepo, 7, patchedReadBasis, []dashboard.Check{
		{Name: "build", State: dashboard.CheckRunning, RunID: 11, RunAttempt: 1, JobID: 21},
	}, *now)
	deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))

	got, ok := patchedList(agg)

	require.True(t, ok)
	assert.Equal(t, dashboard.CheckSuccess, patchedByName(got.Checks, "build").State)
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

// A held run has no jobs, so its approval sends no check fact: the copy's held
// check is all that names it, and it would be served still awaiting approval.
func TestPatchedChecks_ADeliveryOfARunTheReadOnlyHoldsIsAMiss(t *testing.T) {
	t.Parallel()
	agg, now := patchedFixture(t, dashboard.ForgeGitHub)
	agg.KeepChecks(dashboard.ForgeGitHub, patchedRepo, 7, patchedNowBasis, []dashboard.Check{
		{Name: "ci", State: dashboard.CheckAwaitingApproval, RunID: 12},
	}, *now)
	*now = now.Add(time.Second)
	agg.RecordRunDelivery(dashboard.ForgeGitHub, patchedRepo, patchedHead, 12)

	_, ok := patchedList(agg)

	assert.False(t, ok)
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

// Two jobs of a matrix can share a name, and the ledger holds one of them.
func TestPatchedChecks_TwoJobsOfOneNameAreAMiss(t *testing.T) {
	t.Parallel()

	first := jobFact("build", 21, dashboard.CheckStatusCompleted, "success")
	second := jobFact("build", 22, dashboard.CheckStatusCompleted, "success")
	for name, facts := range map[string][]dashboard.CheckFact{
		"the greater job arrives last":  {first, second},
		"the greater job arrives first": {second, first},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			agg, now := patchedFixture(t, dashboard.ForgeGitHub)
			agg.KeepChecks(dashboard.ForgeGitHub, patchedRepo, 7, patchedReadBasis, []dashboard.Check{
				{Name: "build", State: dashboard.CheckRunning, RunID: 11, RunAttempt: 1, JobID: 21},
				{Name: "build", State: dashboard.CheckRunning, RunID: 11, RunAttempt: 1, JobID: 22},
			}, *now)
			for _, f := range facts {
				deliverChecks(agg, now, f)
			}

			_, ok := patchedList(agg)

			assert.False(t, ok, "a job's fact was dropped, so the other job may still show running")
		})
	}
}

// A matrix job with a fixed name drops a fact on every delivery. That says
// nothing about another commit's list (#9251).
func TestPatchedChecks_TwoJobsOfOneNameElsewhereDoNotMatter(t *testing.T) {
	t.Parallel()

	for name, move := range map[string]func(*dashboard.CheckFact){
		"another repository": func(f *dashboard.CheckFact) { f.Repo = "alrayyes/other" },
		"another commit":     func(f *dashboard.CheckFact) { f.Commit = "def5678" },
		"another forge":      func(f *dashboard.CheckFact) { f.Forge = dashboard.ForgeForgejo },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			agg, now := patchedFixture(t, dashboard.ForgeGitHub)
			deliverChecks(agg, now, jobFact("build", 21, dashboard.CheckStatusCompleted, "success"))
			for _, jobID := range []int64{31, 32} {
				f := jobFact("matrix", jobID, dashboard.CheckStatusCompleted, "success")
				move(&f)
				*now = now.Add(time.Second)
				agg.RecordCheckFacts([]dashboard.CheckFact{f})
			}

			got, ok := patchedList(agg)

			require.True(t, ok)
			assert.Equal(t, dashboard.CheckSuccess, patchedByName(got.Checks, "build").State)
		})
	}
}
