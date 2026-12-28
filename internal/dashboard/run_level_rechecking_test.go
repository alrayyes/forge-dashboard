package dashboard_test

import (
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Once the comparison record proves a forge's run deliveries, one of them marks
// the rows of its commit as being rechecked, until a read replaces them. The
// delivery sets nothing else (#8233).

// agreed has n runs delivered and each found the same by a read.
func (f *fjRunFixture) agreed(forge dashboard.Forge, n int) {
	for id := int64(1); id <= int64(n); id++ {
		f.delivered(forge, id, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
		f.compare(forge, jobOfRun(id, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))
	}
}

func (f *fjRunFixture) row() dashboard.PullRequest {
	return f.agg.Get().PullRequests[0]
}

// read is a fetch of the repository that finds CI passing.
func (f *fjRunFixture) read(t *testing.T) {
	t.Helper()

	f.src.setRepo(fjRepo, []dashboard.PullRequest{{
		Forge: dashboard.ForgeForgejo, Repo: fjRepo, Number: 1, Title: "one",
		BaseBranch: "main", HeadBranch: "x", HeadSHA: fjCommit, CI: dashboard.CISuccess,
	}})
	require.True(t, f.agg.RefreshRepo(t.Context(), dashboard.ForgeForgejo, "o", "f", fjRepo))
}

func trustedFjRunFixture(t *testing.T) *fjRunFixture {
	t.Helper()

	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.agreed(dashboard.ForgeForgejo, 20)
	require.False(t, f.row().Rechecking)

	return f
}

func TestRecordRun_AProvenForgejoRunMarksItsPullRequestWithoutReadingIt(t *testing.T) {
	t.Parallel()
	f := trustedFjRunFixture(t)
	fetches := f.src.fetchCalls

	f.delivered(dashboard.ForgeForgejo, 99, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)

	assert.True(t, f.row().Rechecking)
	assert.Empty(t, f.row().CI, "a delivery must not set what a row shows")
	assert.Equal(t, fetches, f.src.fetchCalls)
	assert.Zero(t, f.src.repoFetchCalls[fjRepo])
}

func TestRecordRun_AnUnprovenForgejoRunMarksNothing(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.agreed(dashboard.ForgeForgejo, 19)

	f.delivered(dashboard.ForgeForgejo, 99, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)

	assert.False(t, f.row().Rechecking)
}

func TestRecordRun_ADifferenceTakesTheMarkingAway(t *testing.T) {
	t.Parallel()
	f := trustedFjRunFixture(t)
	f.delivered(dashboard.ForgeForgejo, 98, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
	f.compare(dashboard.ForgeForgejo, jobOfRun(98, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure))
	f.read(t)

	f.delivered(dashboard.ForgeForgejo, 99, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)

	assert.False(t, f.row().Rechecking)
}

// A late delivery for a head since replaced reaches no row.
func TestRecordRun_AProvenRunOfAnotherCommitMarksNothing(t *testing.T) {
	t.Parallel()
	f := trustedFjRunFixture(t)

	f.agg.RecordRun(dashboard.RunFact{
		Forge: dashboard.ForgeForgejo, Repo: fjRepo, Commit: "4444444444444444444444444444444444444444", RunID: 99,
		Status: dashboard.CheckStatusCompleted, Conclusion: dashboard.CheckConclusionFailure,
	})

	assert.False(t, f.row().Rechecking)
}

// Deliveries that are late, repeated or out of order leave the row as the read
// after them found it.
func TestRecordRun_AReadAfterTheDeliverySettlesWhatTheRowShows(t *testing.T) {
	t.Parallel()
	f := trustedFjRunFixture(t)

	for _, conclusion := range []dashboard.CheckConclusion{
		dashboard.CheckConclusionSuccess, dashboard.CheckConclusionFailure, dashboard.CheckConclusionFailure,
	} {
		f.delivered(dashboard.ForgeForgejo, 99, dashboard.CheckStatusCompleted, conclusion)
		require.True(t, f.row().Rechecking)

		f.read(t)

		assert.False(t, f.row().Rechecking)
		assert.Equal(t, dashboard.CISuccess, f.row().CI)
	}
}

// githubChecksProven has twenty GitHub check deliveries, each found the same by
// a read.
func (f *fjRunFixture) githubChecksProven(t *testing.T) {
	t.Helper()

	var facts []dashboard.CheckFact
	var reads []dashboard.Check
	for i := range 20 {
		name := fmt.Sprintf("job-%d", i)
		facts = append(facts, dashboard.CheckFact{Forge: dashboard.ForgeGitHub, Repo: fjRepo, Commit: fjCommit, Source: "workflow", Name: name, Status: dashboard.CheckStatusInProgress})
		reads = append(reads, dashboard.Check{Name: name, Status: dashboard.CheckStatusInProgress})
	}
	f.agg.RecordCheckFacts(facts)
	f.compare(dashboard.ForgeGitHub, reads...)
	require.Equal(t, 20, f.counted(dashboard.ForgeGitHub).Agreed)
}

// GitHub's rows are marked by its check deliveries, never by a run's.
func TestRecordRun_AGitHubRunMarksNothingEvenWithItsChecksProven(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeGitHub)
	f.githubChecksProven(t)

	f.delivered(dashboard.ForgeGitHub, 99, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)

	assert.False(t, f.row().Rechecking)
}
