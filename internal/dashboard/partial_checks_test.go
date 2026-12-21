package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const partialHead = "abc1234def5678abc1234def5678abc1234def56"

func partialFixture(t *testing.T) *dashboard.Aggregator {
	t.Helper()

	return dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return t0 }))
}

func TestPartialChecks_BuildsTheListFromTheFactsHeldForTheCommit(t *testing.T) {
	t.Parallel()

	agg := partialFixture(t)
	started := t0.Add(-time.Minute)
	agg.RecordCheckFacts([]dashboard.CheckFact{
		checkFact(func(f *dashboard.CheckFact) {
			f.Commit, f.Name, f.JobID, f.URL = partialHead, "build", 31, "https://github.com/o/r/actions/runs/9/job/31"
			f.Workflow, f.RunName, f.RunNumber, f.StartedAt = "ci", "CI", 4, &started
			f.Status, f.Conclusion = dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure
		}),
		checkFact(func(f *dashboard.CheckFact) {
			f.Commit, f.Name, f.Status = partialHead, "lint", dashboard.CheckStatusInProgress
		}),
		checkFact(func(f *dashboard.CheckFact) { f.Commit, f.Name = partialHead, "e2e" }),
		checkFact(func(f *dashboard.CheckFact) { f.Commit, f.Name = "other", "elsewhere" }),
	})

	got := agg.PartialChecks(dashboard.ForgeGitHub, "o/r", partialHead)

	require.Len(t, got, 3)
	byName := map[string]dashboard.Check{}
	for _, c := range got {
		byName[c.Name] = c
	}
	build := byName["build"]
	assert.Equal(t, dashboard.CheckFailure, build.State)
	assert.Equal(t, "failure", build.ReportedConclusion)
	assert.EqualValues(t, 31, build.JobID)
	assert.Equal(t, "https://github.com/o/r/actions/runs/9/job/31", build.URL)
	assert.EqualValues(t, 9, build.RunID)
	assert.EqualValues(t, 1, build.RunAttempt)
	assert.EqualValues(t, 4, build.RunNumber)
	assert.Equal(t, "ci", build.Workflow)
	assert.Equal(t, &started, build.StartedAt)
	assert.Nil(t, build.Required, "a delivery cannot say whether protection requires it")
	assert.Empty(t, build.Excerpt)
	assert.Equal(t, dashboard.CheckRunning, byName["lint"].State)
	assert.Equal(t, dashboard.CheckQueued, byName["e2e"].State)
}

func TestPartialChecks_AFactForTheShortCommitNamesTheFullOne(t *testing.T) {
	t.Parallel()

	agg := partialFixture(t)
	agg.RecordCheckFacts([]dashboard.CheckFact{checkFact(func(f *dashboard.CheckFact) { f.Commit = "abc1234" })})

	assert.Len(t, agg.PartialChecks(dashboard.ForgeGitHub, "o/r", partialHead), 1)
}

func TestPartialChecks_IsEmptyForAForgeThatSendsNoCheckEvents(t *testing.T) {
	t.Parallel()

	agg := partialFixture(t)
	agg.RecordCheckFacts([]dashboard.CheckFact{checkFact(func(f *dashboard.CheckFact) { f.Forge = dashboard.ForgeForgejo })})

	assert.Empty(t, agg.PartialChecks(dashboard.ForgeForgejo, "o/r", "abc1234"))
}

func TestPartialChecks_GivesAFinishedCheckWithNoConclusionAnUnknownState(t *testing.T) {
	t.Parallel()

	agg := partialFixture(t)
	agg.RecordCheckFacts([]dashboard.CheckFact{checkFact(func(f *dashboard.CheckFact) { f.Status = dashboard.CheckStatusCompleted })})

	got := agg.PartialChecks(dashboard.ForgeGitHub, "o/r", "abc1234")

	require.Len(t, got, 1)
	assert.Equal(t, dashboard.CheckUnknown, got[0].State)
}
