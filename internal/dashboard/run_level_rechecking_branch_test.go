package dashboard_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A proven run delivery marks the default branch row of its commit too, and
// only a read that succeeds ends a mark (#8233).

const fjMainCommit = "5555555555555555555555555555555555555555"

// fjBranchSource adds a default branch row to the fixture's repository.
type fjBranchSource struct {
	*batchSource

	branchErr error
}

func (s *fjBranchSource) branch() dashboard.MainBranch {
	return dashboard.MainBranch{
		Forge: dashboard.ForgeForgejo, FullName: fjRepo, Branch: "main", Status: dashboard.MainBranchPassed,
		Commit: &dashboard.MainBranchCommit{SHA: fjMainCommit}, FailingJobs: []string{},
	}
}

func (s *fjBranchSource) Fetch(ctx context.Context) dashboard.Result {
	result := s.batchSource.Fetch(ctx)
	result.MainBranches = []dashboard.MainBranch{s.branch()}

	return result
}

func (s *fjBranchSource) FetchMainBranch(context.Context, string, string, string) (dashboard.MainBranch, error) {
	return s.branch(), s.branchErr
}

// trustedFjBranchFixture is trustedFjRunFixture with a default branch row.
func trustedFjBranchFixture(t *testing.T) (*fjRunFixture, *fjBranchSource) {
	t.Helper()

	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	src := &fjBranchSource{batchSource: f.src}
	f.agg = dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(func() time.Time { return *f.now }))
	f.agg.Refresh(t.Context())
	f.agreed(dashboard.ForgeForgejo, 20)
	require.False(t, f.branchRow().Rechecking)

	return f, src
}

func (f *fjRunFixture) branchRow() dashboard.MainBranch {
	return f.agg.Get().MainBranches[0]
}

func (f *fjRunFixture) deliveredOnMain() {
	f.agg.RecordRun(dashboard.RunFact{
		Forge: dashboard.ForgeForgejo, Repo: fjRepo, Commit: fjMainCommit, RunID: 99,
		Status: dashboard.CheckStatusCompleted, Conclusion: dashboard.CheckConclusionFailure,
	})
}

func TestRecordRun_AProvenForgejoRunMarksItsDefaultBranchUntilARead(t *testing.T) {
	t.Parallel()
	f, _ := trustedFjBranchFixture(t)

	f.deliveredOnMain()

	assert.True(t, f.branchRow().Rechecking)
	assert.Equal(t, dashboard.MainBranchPassed, f.branchRow().Status, "a delivery must not set what a row shows")
	assert.False(t, f.row().Rechecking, "the pull request is at another commit")

	f.read(t)

	assert.False(t, f.branchRow().Rechecking)
}

func TestRecordRun_AFailedRefetchKeepsTheMarkUntilALaterRead(t *testing.T) {
	t.Parallel()
	f, src := trustedFjBranchFixture(t)
	f.delivered(dashboard.ForgeForgejo, 99, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)
	f.deliveredOnMain()
	src.failRepoFetches(errors.New("forge unreachable"))
	src.branchErr = errors.New("forge unreachable")

	f.agg.RefreshRepo(t.Context(), dashboard.ForgeForgejo, "o", "f", fjRepo)

	assert.True(t, f.row().Rechecking)
	assert.True(t, f.branchRow().Rechecking)

	// The pull requests are read, the branch still is not.
	src.failRepoFetches(nil)
	f.read(t)

	assert.False(t, f.row().Rechecking)
	assert.True(t, f.branchRow().Rechecking)

	src.branchErr = nil
	f.read(t)

	assert.False(t, f.branchRow().Rechecking)
}

// The record is kept per forge: GitHub's proven check deliveries say nothing of
// Forgejo's run deliveries.
func TestRecordRun_GitHubsProvenChecksDoNotProveForgejosRuns(t *testing.T) {
	t.Parallel()
	forgejo := newFjRunFixture(t, dashboard.ForgeForgejo)
	github := newFjRunFixture(t, dashboard.ForgeGitHub)
	f := &fjRunFixture{
		agg: dashboard.NewAggregator([]dashboard.Source{github.src, forgejo.src}, dashboard.WithClock(func() time.Time { return *forgejo.now })),
		src: forgejo.src, now: forgejo.now,
	}
	f.agg.Refresh(t.Context())
	f.githubChecksProven(t)

	f.delivered(dashboard.ForgeForgejo, 99, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)

	for _, pr := range f.agg.Get().PullRequests {
		assert.False(t, pr.Rechecking, pr.Forge)
	}
}
