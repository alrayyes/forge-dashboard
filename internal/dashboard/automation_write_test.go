package dashboard_test

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type writeLog struct {
	mu     sync.Mutex
	writes []dashboard.AutomationWrite
}

func (l *writeLog) RecordAutomationWrite(_ context.Context, w dashboard.AutomationWrite) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.writes = append(l.writes, w)
}

// facts are the writes without their times, which no test pins.
func (l *writeLog) facts() []dashboard.AutomationWrite {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := append([]dashboard.AutomationWrite(nil), l.writes...)
	for i := range out {
		out[i].At = queueT0
	}

	return out
}

func automatic(by dashboard.Automation, operation string, forge dashboard.Forge, repo string, number int) dashboard.AutomationWrite {
	return dashboard.AutomationWrite{At: queueT0, By: by, Operation: operation, Forge: forge, Repo: repo, Number: number}
}

func TestAutomationWrites_AutoMerge(t *testing.T) {
	t.Parallel()

	t.Run("a merge is recorded", func(t *testing.T) {
		t.Parallel()
		log := &writeLog{}
		src := &fakeAutoMergeSource{}
		src.result = dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true}, PullRequests: []dashboard.PullRequest{amPR(nil)}}
		agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithAutomationWriteRecorder(log))
		agg.EnableAutoMerge(armedStore(armedKey))

		agg.Refresh(t.Context())

		assert.Equal(t, []dashboard.AutomationWrite{automatic(dashboard.AutomationAutoMerge, "merge", dashboard.ForgeForgejo, "alrayyes/a", 1)}, log.facts())
	})

	t.Run("a refused merge is recorded with its error", func(t *testing.T) {
		t.Parallel()
		log := &writeLog{}
		refused := errors.New("refused")
		src := &fakeAutoMergeSource{mergeErr: refused}
		src.result = dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true}, PullRequests: []dashboard.PullRequest{amPR(nil)}}
		agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithAutomationWriteRecorder(log))
		agg.EnableAutoMerge(armedStore(armedKey))

		agg.Refresh(t.Context())

		require.Len(t, log.facts(), 1)
		assert.ErrorIs(t, log.facts()[0].Err, refused)
	})
}

func TestAutomationWrites_AutoUpdateBranch(t *testing.T) {
	t.Parallel()
	log := &writeLog{}
	src := &fakeBranchUpdaterSource{fakeSource: fakeSource{result: dashboard.Result{ //nolint:modernize // as in the auto-update tests
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true}},
	}}}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithAutomationWriteRecorder(log))
	agg.EnableAutoUpdateBranch(&fakeAutoUpdateBranchLister{enabled: map[string]struct{}{"github/alrayyes/a": {}}})

	agg.Refresh(t.Context())

	assert.Equal(t, []dashboard.AutomationWrite{automatic(dashboard.AutomationAutoUpdateBranch, "update_branch", dashboard.ForgeGitHub, "alrayyes/a", 1)}, log.facts())
}

func TestAutomationWrites_QueuedAction(t *testing.T) {
	t.Parallel()
	log := &writeLog{}
	src := &queueSource{health: spentHealth(queueReset), prs: []dashboard.PullRequest{behindPR(5, "alice")}}
	rig := &queueRig{src: src, store: openQueueStore(t, filepath.Join(t.TempDir(), "app.db")), clock: &fakeClock{t: queueT0}}
	rig.agg = dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(rig.clock.now), dashboard.WithQueuedActionBuffer(0), dashboard.WithAutomationWriteRecorder(log))
	rig.agg.EnableQueuedActions(rig.store)
	rig.agg.Refresh(t.Context())
	rig.enqueue(t, dashboard.ActionUpdateBranch, 5)
	rig.resetPasses()

	rig.agg.ProcessQueuedActions(t.Context())

	assert.Equal(t, []dashboard.AutomationWrite{automatic(dashboard.AutomationQueuedAction, "update_branch", dashboard.ForgeGitHub, "o/r", 5)}, log.facts())
}

func TestAutomationWrites_MergeStack(t *testing.T) {
	t.Parallel()
	log := &writeLog{}
	store := openQueueStore(t, filepath.Join(t.TempDir(), "app.db"))
	src := &stackSource{forge: threeStack()}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock((&fakeClock{t: queueT0}).now), dashboard.WithAutomationWriteRecorder(log))
	agg.EnableMergeStacks(store)
	agg.Refresh(t.Context())
	rig := &stackRig{src: src, agg: agg, store: store}
	rig.create(t)

	agg.ProcessMergeStacks(t.Context())

	write := func(operation string, number int) dashboard.AutomationWrite {
		return automatic(dashboard.AutomationMergeStack, operation, dashboard.ForgeGitHub, "o/r", number)
	}
	assert.Equal(t, []dashboard.AutomationWrite{
		write("merge", 1), write("retarget", 2), write("merge", 2), write("retarget", 3), write("merge", 3),
	}, log.facts())
}

func TestAutomationWrites_BotCommands(t *testing.T) {
	t.Parallel()
	behind := func(author string, ci dashboard.CIStatus) dashboard.Result {
		return dashboard.Result{
			Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
			PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 1, Behind: true, Author: author, CI: ci}},
		}
	}
	lister := func() *fakeAutoUpdateBranchLister {
		return &fakeAutoUpdateBranchLister{enabled: map[string]struct{}{"github/alrayyes/a": {}}, authors: []string{"renovate"}}
	}
	write := func(operation string) dashboard.AutomationWrite {
		return automatic(dashboard.AutomationAutoUpdateBranch, operation, dashboard.ForgeGitHub, "alrayyes/a", 1)
	}

	t.Run("a Dependabot rebase and the recreate after it are recorded", func(t *testing.T) {
		t.Parallel()
		log := &writeLog{}
		src := &fakeCommenterAndUpdaterSource{}
		src.result = behind("dependabot", dashboard.CIPending)
		agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithAutomationWriteRecorder(log))
		agg.EnableAutoUpdateBranch(lister())
		agg.Refresh(t.Context())

		src.result = behind("dependabot", dashboard.CIFailure)
		agg.Refresh(t.Context())

		assert.Equal(t, []dashboard.AutomationWrite{write("dependabot"), write("dependabot")}, log.facts())
	})

	t.Run("a Renovate rebase label is recorded", func(t *testing.T) {
		t.Parallel()
		log := &writeLog{}
		src := &fakeLabelerAndUpdaterSource{}
		src.result = behind("renovate", dashboard.CISuccess)
		agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithAutomationWriteRecorder(log))
		agg.EnableAutoUpdateBranch(lister())

		agg.Refresh(t.Context())

		assert.Equal(t, []dashboard.AutomationWrite{write("renovate_rebase")}, log.facts())
	})
}

func TestAutomationWrites_AMergeCutOffByAStoppingServerIsNotRecorded(t *testing.T) {
	t.Parallel()
	log := &writeLog{}
	ctx, cancel := context.WithCancel(t.Context())
	store := openQueueStore(t, filepath.Join(t.TempDir(), "app.db"))
	src := &cutOffSource{forge: threeStack(), stop: cancel}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock((&fakeClock{t: queueT0}).now), dashboard.WithAutomationWriteRecorder(log))
	agg.EnableMergeStacks(store)
	agg.Refresh(t.Context())
	(&stackRig{agg: agg, store: store}).create(t)

	agg.ProcessMergeStacks(ctx)

	assert.Empty(t, log.facts())
}

// cutOffSource stops the server in the middle of a merge.
type cutOffSource struct {
	stackSource

	stop context.CancelFunc
}

func (s *cutOffSource) MergePullRequest(ctx context.Context, _, _ string, _ int, _ string) error {
	s.stop()

	return fmt.Errorf("merge: %w", ctx.Err())
}
