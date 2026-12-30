package dashboard_test

import (
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// jobsPR is a pending pull request with checks queued or running.
func jobsPR(forge dashboard.Forge, repo string, checks dashboard.CheckCounts, pending ...string) dashboard.PullRequest {
	return dashboard.PullRequest{Forge: forge, Repo: repo, Number: 1, CI: dashboard.CIPending, Checks: checks, PendingChecks: pending, HeadSHA: testSHA}
}

func jobsAggregator(t *testing.T, forge dashboard.Forge, prs ...dashboard.PullRequest) (*dashboard.Aggregator, *fakeRepoRefresherSource, *pollClock) {
	t.Helper()

	return jobsAggregatorAt(t, newPollClock(), forge, prs)
}

func jobsAggregatorAt(t *testing.T, clock *pollClock, forge dashboard.Forge, prs []dashboard.PullRequest, opts ...dashboard.AggregatorOption) (*dashboard.Aggregator, *fakeRepoRefresherSource, *pollClock) {
	t.Helper()

	src := newFakeRepoRefresherSource()
	src.forge = forge
	byRepo := make(map[string][]dashboard.PullRequest)
	for _, pr := range prs {
		byRepo[pr.Repo] = append(byRepo[pr.Repo], pr)
	}
	for repo, of := range byRepo {
		src.setRepo(repo, of)
	}
	opts = append(opts, dashboard.WithClock(clock.Now), dashboard.WithCIPollInterval(pollBase))
	agg := dashboard.NewAggregator([]dashboard.Source{src}, opts...)
	agg.Refresh(t.Context())

	return agg, src, clock
}

func readsOfA(src *fakeRepoRefresherSource) func() int {
	return func() int { return src.repoFetchCallCount("o/a") }
}

// Forgejo sends nothing when a job starts or passes (#9194), so a pull request
// with unfinished jobs is read every interval however long it reads the same.
func TestAggregator_PollCI_UnfinishedJobsWithoutCheckWebhooksNeverBackOff(t *testing.T) {
	t.Parallel()

	for name, checks := range map[string]dashboard.CheckCounts{
		"queued":  {Waiting: 6, Queued: 6},
		"running": {Running: 1, Passed: 5},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			agg, src, clock := jobsAggregator(t, dashboard.ForgeForgejo, jobsPR(dashboard.ForgeForgejo, "o/a", checks))

			got := polledMinutes(t, agg, clock, readsOfA(src), 20)

			assert.Len(t, got, 20)
		})
	}
}

// GitHub's check events arrive by webhook and its budget is limited, so its
// polling stays as it was.
func TestAggregator_PollCI_UnfinishedJobsWithCheckWebhooksStillBackOff(t *testing.T) {
	t.Parallel()

	agg, src, clock := jobsAggregator(t, dashboard.ForgeGitHub, jobsPR(dashboard.ForgeGitHub, "o/a", dashboard.CheckCounts{Waiting: 2}))

	got := polledMinutes(t, agg, clock, readsOfA(src), 32)

	assert.Equal(t, []int{0, 1, 3, 7, 15, 30}, got)
}

// A wait no job stands behind can last for good, so it backs off.
func TestAggregator_PollCI_AWaitWithNoJobStillBacksOff(t *testing.T) {
	t.Parallel()

	agg, src, clock := jobsAggregator(t, dashboard.ForgeForgejo,
		jobsPR(dashboard.ForgeForgejo, "o/a", dashboard.CheckCounts{Waiting: 1}, "external/scan"))

	got := polledMinutes(t, agg, clock, readsOfA(src), 32)

	assert.Equal(t, []int{0, 1, 3, 7, 15, 30}, got)
}

// Jobs that show up on a pull request already backed off do not wait out the
// long gap scheduled before them.
func TestAggregator_PollCI_JobsAppearingOnABackedOffPullRequestAreReadAtOnce(t *testing.T) {
	t.Parallel()

	outside := jobsPR(dashboard.ForgeForgejo, "o/a", dashboard.CheckCounts{Waiting: 1}, "external/scan")
	agg, src, clock := jobsAggregator(t, dashboard.ForgeForgejo, outside)
	polledMinutes(t, agg, clock, readsOfA(src), 17) // last read at minute 15, next at 30

	src.setRepo("o/a", []dashboard.PullRequest{jobsPR(dashboard.ForgeForgejo, "o/a", dashboard.CheckCounts{Waiting: 1})})
	agg.Refresh(t.Context())

	got := polledMinutes(t, agg, clock, readsOfA(src), 3)

	assert.Equal(t, []int{0, 1, 2}, got)
}

// readPattern ticks the CI poll and returns how many repo reads each tick made,
// and the most ticks any repo went between two of its own.
func readPattern(t *testing.T, agg *dashboard.Aggregator, src *fakeRepoRefresherSource, clock *pollClock, repos []string, ticks int) (perTick []int, longestGap int) {
	t.Helper()

	counts := make(map[string]int, len(repos))
	for _, repo := range repos {
		counts[repo] = src.repoFetchCallCount(repo)
	}
	lastRead := make(map[string]int, len(repos))
	for tick := 1; tick <= ticks; tick++ {
		agg.PollCI(t.Context())
		clock.advance(pollBase)
		reads := 0
		for _, repo := range repos {
			n := src.repoFetchCallCount(repo)
			if n == counts[repo] {
				continue
			}
			reads += n - counts[repo]
			counts[repo] = n
			if last, ok := lastRead[repo]; ok {
				longestGap = max(longestGap, tick-last)
			}
			lastRead[repo] = tick
		}
		perTick = append(perTick, reads)
	}

	return perTick, longestGap
}

// The reads are bounded per tick, spread over ticks and not bunched, however
// many pull requests a repo has and however out of step their back-offs are.
// Past 150 repos the share grows, so that none waits longer than the back-off's
// own cap.
func TestAggregator_PollCI_ManyReposWithUnfinishedJobsShareTheReads(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ repos, perTick, longestGap int }{
		{repos: 10, perTick: 10, longestGap: 1},
		{repos: 11, perTick: 10, longestGap: 2},
		{repos: 25, perTick: 10, longestGap: 3},
		{repos: 100, perTick: 10, longestGap: 10},
		{repos: 200, perTick: 14, longestGap: 15},
	} {
		t.Run(strconv.Itoa(tc.repos), func(t *testing.T) {
			t.Parallel()

			names := make([]string, tc.repos)
			first := make([]dashboard.PullRequest, tc.repos)
			for i := range names {
				names[i] = "o/r" + strconv.Itoa(i)
				first[i] = jobsPR(dashboard.ForgeForgejo, names[i], dashboard.CheckCounts{Waiting: 1})
			}
			agg, src, clock := jobsAggregatorAt(t, newPollClock(), dashboard.ForgeForgejo, first)
			for range 5 {
				agg.PollCI(t.Context())
				clock.advance(pollBase)
			}
			// Two more per repo arrive later: one with a job, one whose wait
			// has none and backs off on a schedule of its own.
			for i, name := range names {
				second := jobsPR(dashboard.ForgeForgejo, name, dashboard.CheckCounts{Waiting: 1})
				second.Number = 2
				third := jobsPR(dashboard.ForgeForgejo, name, dashboard.CheckCounts{Waiting: 1}, "external/scan")
				third.Number = 3
				src.setRepo(name, []dashboard.PullRequest{first[i], second, third})
			}
			agg.Refresh(t.Context())

			perTick, longestGap := readPattern(t, agg, src, clock, names, 60)

			assert.Equal(t, slices.Repeat([]int{min(tc.perTick, tc.repos)}, 60), perTick, "repo reads on each tick")
			assert.LessOrEqual(t, longestGap, tc.longestGap)
		})
	}
}

// A job can sit queued for days. With nobody using the dashboard it backs off
// like anything else, and is read every interval again once somebody is.
func TestAggregator_PollCI_UnfinishedJobsBackOffWhileNobodyUsesTheDashboard(t *testing.T) {
	t.Parallel()

	clock := newPollClock()
	act := dashboard.NewActivity(15*time.Minute, clock.Now)
	agg, src, _ := jobsAggregatorAt(t, clock, dashboard.ForgeForgejo,
		[]dashboard.PullRequest{jobsPR(dashboard.ForgeForgejo, "o/a", dashboard.CheckCounts{Waiting: 1})},
		dashboard.WithActivity(act))
	polledMinutes(t, agg, clock, readsOfA(src), 40) // idle from minute 15

	idle := polledMinutes(t, agg, clock, readsOfA(src), 45)
	assert.Len(t, idle, 3, "one read every 15 minutes")

	act.Touch()
	assert.Equal(t, []int{0, 1, 2}, polledMinutes(t, agg, clock, readsOfA(src), 3))
}
