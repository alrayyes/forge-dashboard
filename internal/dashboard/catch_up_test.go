package dashboard_test

import (
	"context"
	"maps"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// stampingSource reports one repo with a read stamp, and skips it on an
// incremental pass when that stamp was restored to it.
type stampingSource struct {
	mu          sync.Mutex
	readAt      time.Time
	pr          dashboard.PullRequest
	branch      dashboard.MainBranch
	restored    map[string]dashboard.RepoStamp
	incremental []bool
}

func newStampingSource(now time.Time) *stampingSource {
	long := now.Add(-24 * time.Hour)

	return &stampingSource{
		readAt: now,
		pr:     dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 1, CI: dashboard.CISuccess, UpdatedAt: long},
		branch: dashboard.MainBranch{Forge: dashboard.ForgeGitHub, FullName: "o/a", Status: dashboard.MainBranchPassed, FinishedAt: &long},
	}
}

func (s *stampingSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *stampingSource) RestoreStamps(stamps map[string]dashboard.RepoStamp) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.restored = maps.Clone(stamps)
}

func (s *stampingSource) Fetch(ctx context.Context) dashboard.Result {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.incremental = append(s.incremental, dashboard.Incremental(ctx))
	res := dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1}}
	res.Repos = []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/a", ReadStamp: dashboard.RepoStamp{Token: "t", ReadAt: s.readAt}}}
	if _, known := s.restored["o/a"]; known && dashboard.Incremental(ctx) {
		res.Unchanged = []string{"o/a"}

		return res
	}
	res.PullRequests = []dashboard.PullRequest{s.pr}
	res.MainBranches = []dashboard.MainBranch{s.branch}

	return res
}

func (s *stampingSource) passes() []bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return slices.Clone(s.incremental)
}

func (s *stampingSource) restoredNames() []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	return slices.Collect(maps.Keys(s.restored))
}

// restartAfter saves what first reports and starts a second run
// down after it. Time is real, and read per test: a refresh stamps what it
// saves with the wall clock.
func restartAfter(t *testing.T, first *stampingSource, down time.Duration) (*dashboard.Aggregator, *stampingSource) {
	t.Helper()
	cache := &memSnapshotCache{}
	dashboard.NewAggregator([]dashboard.Source{first}, dashboard.WithSnapshotCache(cache)).Refresh(t.Context())
	second := newStampingSource(time.Now().UTC())

	return dashboard.NewAggregator([]dashboard.Source{second}, dashboard.WithSnapshotCache(cache),
		dashboard.WithClock(func() time.Time { return time.Now().UTC().Add(down) })), second
}

func TestAggregator_AfterARestart_TheFirstRefreshOnlyCatchesUp(t *testing.T) {
	t.Parallel()
	agg, src := restartAfter(t, newStampingSource(time.Now().UTC()), time.Minute)

	agg.Refresh(dashboard.BackgroundForTest(t.Context()))

	assert.Equal(t, []bool{true}, src.passes())
	snap := agg.Get()
	assert.Equal(t, []int{1}, numbers(snap), "the skipped repo keeps its saved pull request")
	require.Len(t, snap.MainBranches, 1)
	assert.Nil(t, snap.MainBranches[0].StaleSince, "the source confirmed the row, so it is not old")
}

func TestAggregator_AfterARestart_AUsersRefreshReadsEverything(t *testing.T) {
	t.Parallel()
	agg, src := restartAfter(t, newStampingSource(time.Now().UTC()), time.Minute)

	agg.Refresh(t.Context())

	assert.Equal(t, []bool{false}, src.passes())
}

func TestAggregator_AfterARestart_SavedRowsThatCannotBeTrustedAreReadAgain(t *testing.T) {
	t.Parallel()
	recent := time.Now().UTC().Add(-time.Minute)
	for name, tc := range map[string]struct {
		change func(*stampingSource)
		down   time.Duration
	}{
		"board too old":           {down: 2 * time.Hour},
		"saved in the future":     {down: -time.Hour},
		"repo read too long ago":  {change: func(s *stampingSource) { s.readAt = time.Now().UTC().Add(-4 * time.Hour) }},
		"pull request CI running": {change: func(s *stampingSource) { s.pr.CI = dashboard.CIPending }},
		"pull request CI failed":  {change: func(s *stampingSource) { s.pr.CI = dashboard.CIFailure }},
		"pull request CI stopped": {change: func(s *stampingSource) { s.pr.CI = dashboard.CICancelled }},
		"checks incomplete":       {change: func(s *stampingSource) { s.pr.ChecksIncomplete = true }},
		"awaiting approval":       {change: func(s *stampingSource) { s.pr.AwaitingWorkflowApproval = true }},
		"new with no checks yet":  {change: func(s *stampingSource) { s.pr.CI, s.pr.UpdatedAt = dashboard.CINone, recent }},
		"main branch running":     {change: func(s *stampingSource) { s.branch.Status = dashboard.MainBranchRunning }},
		"main branch failed":      {change: func(s *stampingSource) { s.branch.Status = dashboard.MainBranchFailed }},
		// A row can read passed while a run has yet to report a check.
		"passed with a run unfinished": {change: func(s *stampingSource) { s.branch.FinishedAt = nil }},
		"passed with a check running":  {change: func(s *stampingSource) { s.branch.Checks.Running = 1 }},
		"passed with a check waiting":  {change: func(s *stampingSource) { s.branch.Checks.Waiting = 1 }},
		"passed with a run held":       {change: func(s *stampingSource) { s.branch.Checks.Held = 1 }},
		"main branch new commit": {change: func(s *stampingSource) {
			s.branch.Status = dashboard.MainBranchNone
			s.branch.Commit = &dashboard.MainBranchCommit{CommittedAt: &recent}
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			first := newStampingSource(time.Now().UTC())
			if tc.change != nil {
				tc.change(first)
			}
			down := tc.down
			if down == 0 {
				down = time.Minute
			}
			agg, src := restartAfter(t, first, down)

			agg.Refresh(dashboard.BackgroundForTest(t.Context()))

			assert.Empty(t, src.restoredNames())
			assert.Equal(t, []bool{false}, src.passes())
		})
	}
}

func TestAggregator_AfterARestart_ServerOnlyFactsOfASkippedRowSurvive(t *testing.T) {
	t.Parallel()
	first := newStampingSource(time.Now().UTC())
	first.pr.BaseSHA = "abc"
	first.pr.RenovateRebaseRequested = true
	first.pr.FailingOnlyForApproval = true
	first.pr.MergeQueue = true
	agg, _ := restartAfter(t, first, time.Minute)

	agg.Refresh(dashboard.BackgroundForTest(t.Context()))

	prs := agg.Get().PullRequests
	require.Len(t, prs, 1)
	assert.Equal(t, "abc", prs[0].BaseSHA)
	assert.True(t, prs[0].RenovateRebaseRequested)
	assert.True(t, prs[0].FailingOnlyForApproval)
	assert.True(t, prs[0].MergeQueue)
}
