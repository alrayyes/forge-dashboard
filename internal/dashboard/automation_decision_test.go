package dashboard_test

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// decisionLog is a writeLog that also takes the decisions.
type decisionLog struct {
	writeLog

	decisions []dashboard.AutomationDecision
}

func (l *decisionLog) RecordAutomationDecision(_ context.Context, d dashboard.AutomationDecision) {
	l.mu.Lock()
	defer l.mu.Unlock()
	d.At, d.Item = time.Time{}, ""
	l.decisions = append(l.decisions, d)
}

func (l *decisionLog) taken() []dashboard.AutomationDecision {
	l.mu.Lock()
	defer l.mu.Unlock()

	return append([]dashboard.AutomationDecision(nil), l.decisions...)
}

// stuckAutoMergeStore can't drop an intent.
type stuckAutoMergeStore struct{ *fakeAutoMergeStore }

func (stuckAutoMergeStore) CancelAutoMerge(context.Context, string, string, int) error {
	return errors.New("database is locked")
}

func autoMergeDecision(outcome dashboard.DecisionOutcome, reason string) dashboard.AutomationDecision {
	return dashboard.AutomationDecision{
		By: dashboard.AutomationAutoMerge, Outcome: outcome, Reason: reason,
		Forge: dashboard.ForgeForgejo, Repo: "alrayyes/a", Number: 1,
	}
}

func decidingAutoMerge(t *testing.T, store dashboard.AutoMergeStore, src *fakeAutoMergeSource, prs ...dashboard.PullRequest) (*dashboard.Aggregator, *decisionLog) {
	t.Helper()
	log := &decisionLog{}
	src.result = dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true}, PullRequests: prs}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithAutomationWriteRecorder(log))
	agg.EnableAutoMerge(store)

	return agg, log
}

func TestAutomationDecisions_AutoMerge(t *testing.T) {
	t.Parallel()

	t.Run("the intent cleared after a merge is recorded", func(t *testing.T) {
		t.Parallel()
		agg, log := decidingAutoMerge(t, armedStore(armedKey), &fakeAutoMergeSource{}, amPR(nil))

		agg.Refresh(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{autoMergeDecision(dashboard.DecisionCleared, "merged")}, log.taken())
	})

	t.Run("the intent cleared for a pull request finished elsewhere is recorded", func(t *testing.T) {
		t.Parallel()
		src := &fakeAutoMergeSource{state: dashboard.PullRequestState{Merged: true}}
		agg, log := decidingAutoMerge(t, armedStore(armedKey), src)

		agg.Refresh(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{autoMergeDecision(dashboard.DecisionCleared, "finished_elsewhere")}, log.taken())
	})

	t.Run("the intent cleared on an empty pull request is recorded", func(t *testing.T) {
		t.Parallel()
		agg, log := decidingAutoMerge(t, armedStore(armedKey), &fakeAutoMergeSource{}, amPR(func(p *dashboard.PullRequest) { p.Empty = true }))

		agg.Refresh(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{autoMergeDecision(dashboard.DecisionCleared, "empty")}, log.taken())
	})

	t.Run("an intent that can't be cleared is recorded once across refreshes", func(t *testing.T) {
		t.Parallel()
		src := &fakeAutoMergeSource{state: dashboard.PullRequestState{Closed: true}}
		agg, log := decidingAutoMerge(t, stuckAutoMergeStore{armedStore(armedKey)}, src)

		agg.Refresh(t.Context())
		agg.Refresh(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{autoMergeDecision(dashboard.DecisionNotCleared, "finished_elsewhere")}, log.taken())
	})
}

// flakyAutoMergeStore fails to drop an intent while stuck.
type flakyAutoMergeStore struct {
	*fakeAutoMergeStore

	stuck bool
}

func (s *flakyAutoMergeStore) CancelAutoMerge(ctx context.Context, forge, repo string, number int) error {
	if s.stuck {
		return errors.New("database is locked")
	}

	return s.fakeAutoMergeStore.CancelAutoMerge(ctx, forge, repo, number)
}

func TestAutomationDecisions_Repeats(t *testing.T) {
	t.Parallel()

	notCleared := autoMergeDecision(dashboard.DecisionNotCleared, "finished_elsewhere")
	cleared := autoMergeDecision(dashboard.DecisionCleared, "finished_elsewhere")

	t.Run("an intent armed again fails as news", func(t *testing.T) {
		t.Parallel()
		store := &flakyAutoMergeStore{fakeAutoMergeStore: armedStore(armedKey), stuck: true}
		agg, log := decidingAutoMerge(t, store, &fakeAutoMergeSource{state: dashboard.PullRequestState{Closed: true}})

		agg.Refresh(t.Context())
		store.stuck = false
		agg.Refresh(t.Context())
		store.armed[armedKey] = struct{}{}
		store.stuck = true
		agg.Refresh(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{notCleared, cleared, notCleared}, log.taken())
	})

	t.Run("a failure still going after an hour is recorded again", func(t *testing.T) {
		t.Parallel()
		clock := &fakeClock{t: queueT0}
		log := &decisionLog{}
		src := &fakeAutoMergeSource{state: dashboard.PullRequestState{Closed: true}}
		src.result = dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true}}
		agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(clock.now), dashboard.WithAutomationWriteRecorder(log))
		agg.EnableAutoMerge(stuckAutoMergeStore{armedStore(armedKey)})

		agg.Refresh(t.Context())
		clock.advance(59 * time.Minute)
		agg.Refresh(t.Context())
		clock.advance(time.Minute)
		agg.Refresh(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{notCleared, notCleared}, log.taken())
	})

	t.Run("a new queued action is postponed as news", func(t *testing.T) {
		t.Parallel()
		rig := newQueueRig(t, behindPR(5, "alice"))
		rig.enqueue(t, dashboard.ActionUpdateBranch, 5)
		log := rig.deciding(t)
		rig.resetPasses()
		rig.src.setHealth(dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: false})

		rig.agg.ProcessQueuedActions(t.Context())
		_, err := rig.store.CancelQueuedAction(t.Context(), rig.only(t).ID)
		require.NoError(t, err)
		rig.enqueue(t, dashboard.ActionUpdateBranch, 5)
		rig.clock.advance(time.Minute)
		rig.agg.ProcessQueuedActions(t.Context())

		postponed := queuedDecision(dashboard.DecisionPostponed, "unanswered")
		assert.Equal(t, []dashboard.AutomationDecision{postponed, postponed}, log.taken())
	})

	t.Run("a stack that waits again after getting on is news", func(t *testing.T) {
		t.Parallel()
		forge := threeStack()
		// Checks still running hold the job once the forge answers again.
		forge.members[1].CI = dashboard.CIPending
		unreachable := &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: errors.New("no route")}
		forge.readErr = unreachable
		clock := &fakeClock{t: queueT0}
		log := &decisionLog{}
		store := openQueueStore(t, filepath.Join(t.TempDir(), "app.db"))
		agg := dashboard.NewAggregator([]dashboard.Source{&stackSource{forge: forge}},
			dashboard.WithClock(clock.now), dashboard.WithAutomationWriteRecorder(log))
		agg.EnableMergeStacks(store)
		agg.Refresh(t.Context())
		rig := &stackRig{agg: agg, store: store}
		rig.create(t)

		agg.ProcessMergeStacks(t.Context())
		forge.readErr = nil
		clock.advance(2 * time.Minute)
		agg.ProcessMergeStacks(t.Context())
		forge.readErr = unreachable
		clock.advance(2 * time.Minute)
		agg.ProcessMergeStacks(t.Context())

		waits := 0
		for _, d := range log.taken() {
			if d.Outcome == dashboard.DecisionWaiting {
				waits++
			}
		}
		assert.Equal(t, 2, waits)
	})
}

func (r *queueRig) deciding(t *testing.T) *decisionLog {
	t.Helper()
	log := &decisionLog{}
	r.agg = dashboard.NewAggregator([]dashboard.Source{r.src}, dashboard.WithClock(r.clock.now),
		dashboard.WithQueuedActionBuffer(0), dashboard.WithAutomationWriteRecorder(log))
	r.agg.EnableQueuedActions(r.store)
	r.agg.Refresh(t.Context())

	return log
}

func queuedDecision(outcome dashboard.DecisionOutcome, reason string) dashboard.AutomationDecision {
	return dashboard.AutomationDecision{
		By: dashboard.AutomationQueuedAction, Outcome: outcome, Reason: reason, Action: dashboard.ActionUpdateBranch,
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 5,
	}
}

// unsavableQueue reads the queue and can't write it.
type unsavableQueue struct{ dashboard.QueuedActionStore }

func (unsavableQueue) UpdateQueuedAction(context.Context, dashboard.QueuedAction) (bool, error) {
	return false, errors.New("database is locked")
}

func TestAutomationDecisions_QueuedActions(t *testing.T) {
	t.Parallel()

	start := func(t *testing.T) (*queueRig, *decisionLog) {
		t.Helper()
		rig := newQueueRig(t, behindPR(5, "alice"))
		rig.enqueue(t, dashboard.ActionUpdateBranch, 5)

		return rig, rig.deciding(t)
	}

	t.Run("a skipped action is recorded with why", func(t *testing.T) {
		t.Parallel()
		rig, log := start(t)
		rig.resetPasses()
		rig.src.setPRs()

		rig.agg.ProcessQueuedActions(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{queuedDecision(dashboard.DecisionSkipped, string(dashboard.ActionNotOpen))}, log.taken())
	})

	t.Run("a postponed action is recorded once for repeats", func(t *testing.T) {
		t.Parallel()
		rig, log := start(t)
		rig.resetPasses()
		rig.src.setHealth(dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: false})

		rig.agg.ProcessQueuedActions(t.Context())
		rig.clock.advance(6 * time.Minute)
		rig.agg.ProcessQueuedActions(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{queuedDecision(dashboard.DecisionPostponed, "unanswered")}, log.taken())
	})

	t.Run("giving up is recorded as failed", func(t *testing.T) {
		t.Parallel()
		rig, log := start(t)
		rig.resetPasses()
		rig.clock.advance(time.Hour)
		rig.src.setHealth(dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: false})

		rig.agg.ProcessQueuedActions(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{queuedDecision(dashboard.DecisionFailed, string(dashboard.ActionUnknown))}, log.taken())
	})

	t.Run("a refused write is only a write", func(t *testing.T) {
		t.Parallel()
		rig, log := start(t)
		rig.resetPasses()
		rig.src.failWith = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: errors.New("forbidden")}

		rig.agg.ProcessQueuedActions(t.Context())

		assert.Len(t, log.facts(), 1)
		assert.Empty(t, log.taken())
	})

	t.Run("a reschedule that can't be saved is recorded", func(t *testing.T) {
		t.Parallel()
		rig, _ := start(t)
		log := &decisionLog{}
		rig.agg = dashboard.NewAggregator([]dashboard.Source{rig.src}, dashboard.WithClock(rig.clock.now),
			dashboard.WithQueuedActionBuffer(0), dashboard.WithAutomationWriteRecorder(log))
		rig.agg.EnableQueuedActions(unsavableQueue{rig.store})
		rig.resetPasses()
		rig.src.setHealth(dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: false})

		rig.agg.ProcessQueuedActions(t.Context())
		rig.agg.ProcessQueuedActions(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{queuedDecision(dashboard.DecisionNotRescheduled, "unanswered")}, log.taken())
	})

	t.Run("an outcome that can't be saved is recorded", func(t *testing.T) {
		t.Parallel()
		rig, _ := start(t)
		log := &decisionLog{}
		rig.agg = dashboard.NewAggregator([]dashboard.Source{rig.src}, dashboard.WithClock(rig.clock.now),
			dashboard.WithQueuedActionBuffer(0), dashboard.WithAutomationWriteRecorder(log))
		rig.agg.EnableQueuedActions(unsavableQueue{rig.store})
		rig.resetPasses()
		rig.src.setPRs()

		rig.agg.ProcessQueuedActions(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{queuedDecision(dashboard.DecisionNotRecorded, string(dashboard.ActionNotOpen))}, log.taken())
	})
}

func decidingStack(t *testing.T, forge *stackForge) (*stackRig, *decisionLog) {
	t.Helper()
	log := &decisionLog{}
	store := openQueueStore(t, filepath.Join(t.TempDir(), "app.db"))
	clock := &fakeClock{t: queueT0}
	src := &stackSource{forge: forge}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(clock.now), dashboard.WithAutomationWriteRecorder(log))
	agg.EnableMergeStacks(store)
	agg.Refresh(t.Context())

	return &stackRig{src: src, agg: agg, store: store}, log
}

func stackDecision(job string, outcome dashboard.DecisionOutcome, reason dashboard.ActionCode) dashboard.AutomationDecision {
	return dashboard.AutomationDecision{
		By: dashboard.AutomationMergeStack, Outcome: outcome, Reason: string(reason), Job: job,
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1,
	}
}

func TestAutomationDecisions_MergeStacks(t *testing.T) {
	t.Parallel()

	t.Run("a job that ends without merging is recorded with why", func(t *testing.T) {
		t.Parallel()
		forge := threeStack()
		forge.members[1].Conflict = true
		rig, log := decidingStack(t, forge)
		job := rig.create(t)

		rig.agg.ProcessMergeStacks(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{stackDecision(job.ID, dashboard.DecisionFailed, dashboard.ActionConflict)}, log.taken())
	})

	t.Run("a refused stack is recorded", func(t *testing.T) {
		t.Parallel()
		forge := threeStack()
		forge.members[2].AutoMergeArmed = true
		rig, log := decidingStack(t, forge)
		job := rig.create(t)

		rig.agg.ProcessMergeStacks(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{stackDecision(job.ID, dashboard.DecisionRefused, dashboard.ActionNotMergeable)}, log.taken())
	})

	t.Run("a job waiting out the forge is recorded", func(t *testing.T) {
		t.Parallel()
		forge := threeStack()
		forge.readErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: errors.New("no route")}
		rig, log := decidingStack(t, forge)
		job := rig.create(t)

		rig.agg.ProcessMergeStacks(t.Context())

		got := log.taken()
		require.Len(t, got, 1)
		want := stackDecision(job.ID, dashboard.DecisionWaiting, dashboard.ActionForgeUnreachable)
		want.Number = got[0].Number
		assert.Equal(t, want, got[0])
	})

	t.Run("a job whose progress can't be saved is recorded once", func(t *testing.T) {
		t.Parallel()
		rig, log := decidingStack(t, threeStack())
		job := rig.create(t)
		rig.agg.EnableMergeStacks(unsavableStacks{rig.store})

		rig.agg.ProcessMergeStacks(t.Context())
		rig.agg.ProcessMergeStacks(t.Context())

		assert.Equal(t, []dashboard.AutomationDecision{stackDecision(job.ID, dashboard.DecisionNotAdvanced, "")}, log.taken())
	})

	t.Run("a job no client can serve is recorded", func(t *testing.T) {
		t.Parallel()
		rig, log := decidingStack(t, threeStack())
		job, err := dashboard.NewMergeStackJob(dashboard.ForgeForgejo, "o/r", "main", []int{1, 2}, queueT0)
		require.NoError(t, err)
		job, err = rig.store.CreateMergeStackJob(t.Context(), job)
		require.NoError(t, err)

		rig.agg.ProcessMergeStacks(t.Context())

		want := stackDecision(job.ID, dashboard.DecisionFailed, dashboard.ActionNotMergeable)
		want.Forge = dashboard.ForgeForgejo
		assert.Equal(t, []dashboard.AutomationDecision{want}, log.taken())
	})
}

// unsavableStacks reads the jobs and can't save one.
type unsavableStacks struct{ dashboard.MergeStackJobStore }

func (unsavableStacks) SaveMergeStackJob(context.Context, dashboard.MergeStackJob) (bool, error) {
	return false, errors.New("database is locked")
}
