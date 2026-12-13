package dashboard_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const overdueKey = "forgejo/alrayyes/a#1"

type scheduledMergeLog struct {
	mu     sync.Mutex
	events []dashboard.ScheduledMergeEvent
}

func (l *scheduledMergeLog) RecordScheduledMerge(_ context.Context, e dashboard.ScheduledMergeEvent) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.events = append(l.events, e)
}

func (l *scheduledMergeLog) outcomes() []dashboard.ScheduledMergeOutcome {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]dashboard.ScheduledMergeOutcome, 0, len(l.events))
	for _, e := range l.events {
		out = append(out, e.Outcome)
	}

	return out
}

// watchRig is an aggregator whose scheduled-merge watch runs on a clock and a
// timer the test drives.
type watchRig struct {
	agg *dashboard.Aggregator
	src *fakeSource
	log *scheduledMergeLog
	now time.Time
	due []func()
}

func newWatchRig(t *testing.T, mutate func(*dashboard.PullRequest)) *watchRig {
	t.Helper()

	r := &watchRig{log: &scheduledMergeLog{}, now: time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC), src: &fakeSource{}}
	watch := dashboard.NewScheduledMergeWatch(func() time.Time { return r.now }, func(_ time.Duration, f func()) func() bool {
		r.due = append(r.due, f)

		return func() bool { return true }
	})
	watch.SetRecorder(r.log)
	r.set(mutate)
	r.agg = dashboard.NewAggregator([]dashboard.Source{r.src}, dashboard.WithScheduledMergeWatch(watch))
	r.agg.Refresh(t.Context())

	return r
}

func forgeScheduled(pr *dashboard.PullRequest) {
	on := true
	pr.AutoMergeEnabled = &on
	pr.AutoMergeHeldBy = dashboard.AutoMergeHeldByForge
	pr.HeadSHA = "aaa"
}

func (r *watchRig) set(mutate func(*dashboard.PullRequest)) {
	prs := []dashboard.PullRequest{}
	if mutate != nil {
		prs = append(prs, amPR(mutate))
	}
	r.src.result = dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true},
		PullRequests: prs,
	}
}

func (r *watchRig) wait(d time.Duration) {
	r.now = r.now.Add(d)
	due := r.due
	r.due = nil
	for _, f := range due {
		f()
	}
}

func (r *watchRig) overdue() bool { return r.agg.AutoMergeReport().Overdue[overdueKey] }

func TestScheduledMergeWatch_ReadyAndNotMerged_IsOverdueAndWarnsOnce(t *testing.T) {
	t.Parallel()

	r := newWatchRig(t, forgeScheduled)
	assert.False(t, r.overdue(), "the forge gets a few minutes first")

	r.wait(dashboard.ScheduledMergeGrace)
	assert.True(t, r.overdue())

	r.agg.Refresh(t.Context())
	r.wait(time.Hour)

	require.Equal(t, []dashboard.ScheduledMergeOutcome{dashboard.ScheduledMergeSeen, dashboard.ScheduledMergeNotMerged}, r.log.outcomes())
	warn := r.log.events[1]
	assert.Equal(t, "aaa", warn.HeadSHA)
	assert.Equal(t, dashboard.MergeMergeable, warn.MergeStatus)
	assert.Equal(t, dashboard.CISuccess, warn.CI)
}

func TestScheduledMergeWatch_ATimerTellsSubscribersWhenTheGraceEnds(t *testing.T) {
	t.Parallel()

	r := newWatchRig(t, forgeScheduled)
	ch, unsubscribe := r.agg.Subscribe()
	defer unsubscribe()
	lastBoard(ch)

	r.wait(dashboard.ScheduledMergeGrace)

	assert.Len(t, ch, 1, "a stream client hears of it without a refresh")
}

func TestScheduledMergeWatch_APushStartsTheWaitAgain(t *testing.T) {
	t.Parallel()

	r := newWatchRig(t, forgeScheduled)
	r.wait(dashboard.ScheduledMergeGrace)

	r.set(func(pr *dashboard.PullRequest) { forgeScheduled(pr); pr.HeadSHA = "bbb" })
	r.agg.Refresh(t.Context())

	assert.False(t, r.overdue())
	assert.Equal(t, []dashboard.ScheduledMergeOutcome{
		dashboard.ScheduledMergeSeen, dashboard.ScheduledMergeNotMerged, dashboard.ScheduledMergePushed,
	}, r.log.outcomes())
}

func TestScheduledMergeWatch_ADraftStartsTheWaitAgain(t *testing.T) {
	t.Parallel()

	r := newWatchRig(t, forgeScheduled)
	r.wait(dashboard.ScheduledMergeGrace)

	// A draft's schedule isn't read.
	r.set(func(pr *dashboard.PullRequest) {
		forgeScheduled(pr)
		pr.Draft, pr.AutoMergeEnabled, pr.AutoMergeHeldBy = true, nil, ""
	})
	r.agg.Refresh(t.Context())
	assert.False(t, r.overdue())

	r.wait(time.Hour)
	r.set(forgeScheduled)
	r.agg.Refresh(t.Context())

	assert.False(t, r.overdue(), "the forge gets its few minutes again once it is ready")
}

func TestScheduledMergeWatch_NotReadyIsNeverOverdue(t *testing.T) {
	t.Parallel()

	strict := true
	for name, mutate := range map[string]func(*dashboard.PullRequest){
		"checks running":  func(pr *dashboard.PullRequest) { pr.CI = dashboard.CIPending },
		"conflict":        func(pr *dashboard.PullRequest) { pr.MergeStatus = dashboard.MergeConflicting },
		"draft":           func(pr *dashboard.PullRequest) { pr.Draft = true },
		"branch to bring": func(pr *dashboard.PullRequest) { pr.Behind, pr.BaseRequiresUpToDate = true, &strict },
		"held by the app": func(pr *dashboard.PullRequest) { pr.AutoMergeHeldBy = dashboard.AutoMergeHeldByDashboard },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			r := newWatchRig(t, func(pr *dashboard.PullRequest) { forgeScheduled(pr); mutate(pr) })
			r.wait(time.Hour)

			assert.False(t, r.overdue())
			assert.NotContains(t, r.log.outcomes(), dashboard.ScheduledMergeNotMerged)
		})
	}
}

func TestScheduledMergeWatch_RecordsHowTheScheduleEnded(t *testing.T) {
	t.Parallel()

	off := false
	for name, tc := range map[string]struct {
		end  func(t *testing.T, r *watchRig)
		want dashboard.ScheduledMergeOutcome
	}{
		"cancelled": {func(t *testing.T, r *watchRig) {
			t.Helper()
			r.set(func(pr *dashboard.PullRequest) {
				forgeScheduled(pr)
				pr.AutoMergeEnabled, pr.AutoMergeHeldBy = &off, ""
			})
			r.agg.Refresh(t.Context())
		}, dashboard.ScheduledMergeCancelled},
		"merged": {func(_ *testing.T, r *watchRig) {
			r.agg.MarkMerged(dashboard.ForgeForgejo, "alrayyes/a", 1)
		}, dashboard.ScheduledMergeMerged},
		"the forge's merged fact": {func(_ *testing.T, r *watchRig) {
			r.agg.Report(dashboard.Fact{Kind: dashboard.FactPullRequestMerged, Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: 1})
		}, dashboard.ScheduledMergeMerged},
		"the forge's closed fact": {func(_ *testing.T, r *watchRig) {
			r.agg.Report(dashboard.Fact{Kind: dashboard.FactPullRequestClosed, Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: 1})
		}, dashboard.ScheduledMergeLeft},
		"gone from the forge's list": {func(t *testing.T, r *watchRig) {
			t.Helper()
			r.set(nil)
			r.agg.Refresh(t.Context())
		}, dashboard.ScheduledMergeLeft},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			r := newWatchRig(t, forgeScheduled)
			tc.end(t, r)
			r.agg.Refresh(t.Context())

			assert.Equal(t, []dashboard.ScheduledMergeOutcome{dashboard.ScheduledMergeSeen, tc.want}, r.log.outcomes())
		})
	}
}

func TestAutoMergeOverdueStatusOf(t *testing.T) {
	t.Parallel()

	t.Run("no reason known", func(t *testing.T) {
		t.Parallel()

		got := dashboard.AutoMergeOverdueStatusOf(amPR(forgeScheduled))

		assert.Equal(t, dashboard.AutoMergeStopped, got.State)
		assert.Equal(t, dashboard.ActionForgeHasNotMerged, got.Code)
		assert.Equal(t, "Auto-merge hasn't happened: checks passed, but the forge hasn't merged it.", got.Message)
	})

	t.Run("the forge's block is the reason", func(t *testing.T) {
		t.Parallel()

		got := dashboard.AutoMergeOverdueStatusOf(amPR(func(pr *dashboard.PullRequest) {
			forgeScheduled(pr)
			pr.MergeStatus = dashboard.MergeBlocked
		}))

		assert.Equal(t, dashboard.ActionForgeHasNotMerged, got.Code)
		assert.Equal(t, "Auto-merge hasn't happened: checks passed, but blocked by the forge.", got.Message)
	})
}
