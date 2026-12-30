package dashboard_test

import (
	"context"
	"errors"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// jobsBranchSource is a RepoRefresher with a default-branch row per repo, which
// every read answers unchanged.
type jobsBranchSource struct {
	*fakeRepoRefresherSource

	rows []dashboard.MainBranch
}

func (s *jobsBranchSource) Fetch(ctx context.Context) dashboard.Result {
	result := s.fakeRepoRefresherSource.Fetch(ctx)
	result.MainBranches = slices.Clone(s.rows)

	return result
}

func (s *jobsBranchSource) FetchMainBranch(_ context.Context, _, _, fullName string) (dashboard.MainBranch, error) {
	i := slices.IndexFunc(s.rows, func(r dashboard.MainBranch) bool { return r.FullName == fullName })

	return s.rows[i], nil
}

func queuedBranch(repo string) dashboard.MainBranch {
	return dashboard.MainBranch{
		Forge: dashboard.ForgeForgejo, FullName: repo, FailingJobs: []string{},
		Status: dashboard.MainBranchRunning, Checks: dashboard.CheckCounts{Waiting: 3, Queued: 3},
	}
}

func branchJobsAggregator(t *testing.T, clock *pollClock, repos []string, opts ...dashboard.AggregatorOption) (*dashboard.Aggregator, *jobsBranchSource) {
	t.Helper()

	src := &jobsBranchSource{fakeRepoRefresherSource: newFakeRepoRefresherSource()}
	src.forge = dashboard.ForgeForgejo
	for _, repo := range repos {
		src.setRepo(repo, nil)
		src.rows = append(src.rows, queuedBranch(repo))
	}
	opts = append(opts, dashboard.WithClock(clock.Now), dashboard.WithCIPollInterval(pollBase))
	agg := dashboard.NewAggregator([]dashboard.Source{src}, opts...)
	agg.Refresh(t.Context())

	return agg, src
}

func repoNames(n int) []string {
	names := make([]string, n)
	for i := range names {
		names[i] = "o/r" + strconv.Itoa(i)
	}

	return names
}

// Forgejo sends nothing when a job starts (#9204), so a default branch with
// unfinished jobs is read every interval however long it reads the same.
func TestAggregator_PollCI_UnfinishedDefaultBranchJobsNeverBackOff(t *testing.T) {
	t.Parallel()

	clock := newPollClock()
	agg, src := branchJobsAggregator(t, clock, []string{"o/a"})

	got := polledMinutes(t, agg, clock, readsOfA(src.fakeRepoRefresherSource), 20)

	assert.Len(t, got, 20)
}

// One repo read covers its pull requests and its default branch, so a repo with
// unfinished jobs on both is not read twice.
func TestAggregator_PollCI_APullRequestAndTheDefaultBranchShareOneRead(t *testing.T) {
	t.Parallel()

	clock := newPollClock()
	agg, src := branchJobsAggregator(t, clock, []string{"o/a"})
	src.setRepo("o/a", []dashboard.PullRequest{jobsPR(dashboard.ForgeForgejo, "o/a", dashboard.CheckCounts{Waiting: 1})})
	agg.Refresh(t.Context())

	perTick, longestGap := readPattern(t, agg, src.fakeRepoRefresherSource, clock, []string{"o/a"}, 20)

	assert.Equal(t, slices.Repeat([]int{1}, 20), perTick)
	assert.Equal(t, 1, longestGap)
}

// Default branches take the same turns as pull requests: the reads a tick costs
// do not grow with the number of branches.
func TestAggregator_PollCI_ManyUnfinishedDefaultBranchesShareTheReads(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ repos, perTick, longestGap int }{
		{repos: 10, perTick: 10, longestGap: 1},
		{repos: 25, perTick: 10, longestGap: 3},
		{repos: 200, perTick: 14, longestGap: 15},
	} {
		t.Run(strconv.Itoa(tc.repos), func(t *testing.T) {
			t.Parallel()

			clock := newPollClock()
			names := repoNames(tc.repos)
			agg, src := branchJobsAggregator(t, clock, names)

			perTick, longestGap := readPattern(t, agg, src.fakeRepoRefresherSource, clock, names, 60)

			assert.Equal(t, slices.Repeat([]int{tc.perTick}, 60), perTick, "repo reads on each tick")
			assert.LessOrEqual(t, longestGap, tc.longestGap)
		})
	}
}

// A forge that doesn't answer is asked once a tick, not once for the pull
// requests and again for the default branch.
func TestAggregator_PollCI_AFailedSharedReadIsNotRepeatedForTheDefaultBranch(t *testing.T) {
	t.Parallel()

	clock := newPollClock()
	agg, src := branchJobsAggregator(t, clock, []string{"o/a"})
	src.setRepo("o/a", []dashboard.PullRequest{jobsPR(dashboard.ForgeForgejo, "o/a", dashboard.CheckCounts{Waiting: 1})})
	agg.Refresh(t.Context())
	src.failRepoFetches(errors.New("forge is down"))

	perTick, _ := readPattern(t, agg, src.fakeRepoRefresherSource, clock, []string{"o/a"}, 5)

	assert.Equal(t, slices.Repeat([]int{1}, 5), perTick)
}

func TestAggregator_PollCI_UnfinishedDefaultBranchBacksOffWhileNobodyUsesTheDashboard(t *testing.T) {
	t.Parallel()

	clock := newPollClock()
	act := dashboard.NewActivity(15*time.Minute, clock.Now)
	agg, src := branchJobsAggregator(t, clock, []string{"o/a"}, dashboard.WithActivity(act))
	reads := readsOfA(src.fakeRepoRefresherSource)
	polledMinutes(t, agg, clock, reads, 40) // idle from minute 15

	assert.Len(t, polledMinutes(t, agg, clock, reads, 45), 3, "one read every 15 minutes")
}
