package dashboard_test

import (
	"fmt"
	"strconv"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// jobsPR is a pending pull request with checks queued or running.
func jobsPR(forge dashboard.Forge, repo string, checks dashboard.CheckCounts, pending ...string) dashboard.PullRequest {
	return dashboard.PullRequest{Forge: forge, Repo: repo, Number: 1, CI: dashboard.CIPending, Checks: checks, PendingChecks: pending, HeadSHA: testSHA}
}

func jobsAggregator(t *testing.T, forge dashboard.Forge, prs ...dashboard.PullRequest) (*dashboard.Aggregator, *fakeRepoRefresherSource, *pollClock) {
	t.Helper()

	clock := newPollClock()
	src := newFakeRepoRefresherSource()
	src.forge = forge
	for _, pr := range prs {
		src.setRepo(pr.Repo, []dashboard.PullRequest{pr})
	}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(clock.Now), dashboard.WithCIPollInterval(pollBase))
	agg.Refresh(t.Context())

	return agg, src, clock
}

func repoReads(src *fakeRepoRefresherSource, repo string) func() int {
	return func() int { return src.repoFetchCallCount(repo) }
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

			got := polledMinutes(t, agg, clock, repoReads(src, "o/a"), 20)

			assert.Len(t, got, 20)
		})
	}
}

// GitHub's check events arrive by webhook and its budget is limited, so its
// polling stays as it was.
func TestAggregator_PollCI_UnfinishedJobsWithCheckWebhooksStillBackOff(t *testing.T) {
	t.Parallel()

	agg, src, clock := jobsAggregator(t, dashboard.ForgeGitHub, jobsPR(dashboard.ForgeGitHub, "o/a", dashboard.CheckCounts{Waiting: 2}))

	got := polledMinutes(t, agg, clock, repoReads(src, "o/a"), 32)

	assert.Equal(t, []int{0, 1, 3, 7, 15, 30}, got)
}

// A wait no job stands behind can last for good, so it backs off.
func TestAggregator_PollCI_AWaitWithNoJobStillBacksOff(t *testing.T) {
	t.Parallel()

	agg, src, clock := jobsAggregator(t, dashboard.ForgeForgejo,
		jobsPR(dashboard.ForgeForgejo, "o/a", dashboard.CheckCounts{Waiting: 1}, "external/scan"))

	got := polledMinutes(t, agg, clock, repoReads(src, "o/a"), 32)

	assert.Equal(t, []int{0, 1, 3, 7, 15, 30}, got)
}

// Jobs that show up on a pull request already backed off do not wait out the
// long gap scheduled before them.
func TestAggregator_PollCI_JobsAppearingOnABackedOffPullRequestAreReadAtOnce(t *testing.T) {
	t.Parallel()

	outside := jobsPR(dashboard.ForgeForgejo, "o/a", dashboard.CheckCounts{Waiting: 1}, "external/scan")
	agg, src, clock := jobsAggregator(t, dashboard.ForgeForgejo, outside)
	polledMinutes(t, agg, clock, repoReads(src, "o/a"), 17) // last read at minute 15, next at 30

	src.setRepo("o/a", []dashboard.PullRequest{jobsPR(dashboard.ForgeForgejo, "o/a", dashboard.CheckCounts{Waiting: 1})})
	agg.Refresh(t.Context())

	got := polledMinutes(t, agg, clock, repoReads(src, "o/a"), 3)

	assert.Equal(t, []int{0, 1, 2}, got)
}

// The extra reads are bounded: however many repos have unfinished jobs, they
// average no more than ten repo reads an interval between them.
func TestAggregator_PollCI_ManyReposWithUnfinishedJobsShareTheExtraReads(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ repos, every int }{{10, 1}, {11, 2}, {25, 3}, {200, 15}} {
		t.Run(strconv.Itoa(tc.repos), func(t *testing.T) {
			t.Parallel()

			var prs []dashboard.PullRequest
			for i := range tc.repos {
				prs = append(prs, jobsPR(dashboard.ForgeForgejo, fmt.Sprintf("o/r%d", i), dashboard.CheckCounts{Waiting: 1}))
			}
			agg, src, clock := jobsAggregator(t, dashboard.ForgeForgejo, prs...)
			polledMinutes(t, agg, clock, repoReads(src, "o/r0"), 60) // past the doubling

			got := polledMinutes(t, agg, clock, repoReads(src, "o/r0"), 2*tc.every)

			assert.Len(t, got, 2, "one read every %d intervals", tc.every)
		})
	}
}
