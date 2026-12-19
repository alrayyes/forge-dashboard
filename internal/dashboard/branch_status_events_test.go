package dashboard_test

import (
	"context"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type branchStatusLog struct {
	mu       sync.Mutex
	changes  []dashboard.BranchStatusChange
	discards []dashboard.BranchStatusDiscard
}

func (l *branchStatusLog) RecordBranchStatusChange(_ context.Context, c dashboard.BranchStatusChange) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.changes = append(l.changes, c)
}

func (l *branchStatusLog) RecordBranchStatusDiscard(_ context.Context, d dashboard.BranchStatusDiscard) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.discards = append(l.discards, d)
}

func (l *branchStatusLog) changed() []dashboard.BranchStatusChange {
	l.mu.Lock()
	defer l.mu.Unlock()

	return append([]dashboard.BranchStatusChange(nil), l.changes...)
}

func branchRows(status dashboard.MainBranchStatus) (dashboard.MainBranch, dashboard.MainBranch) {
	return dashboard.MainBranch{Branch: "main", Status: dashboard.MainBranchRunning, Checks: dashboard.CheckCounts{Running: 2}},
		dashboard.MainBranch{Branch: "main", Status: status, Checks: dashboard.CheckCounts{Passed: 2}}
}

// A poll that moves a default branch from running to passed says so, once,
// with the poll as its source (#7919).
func TestAggregator_PollCI_RecordsABranchStatusChangeFromAPoll(t *testing.T) {
	t.Parallel()
	log := &branchStatusLog{}
	polled, current := branchRows(dashboard.MainBranchPassed)
	agg := dashboard.NewAggregator([]dashboard.Source{newForgejoBranchSource(polled, current)}, dashboard.WithBranchStatusRecorder(log))
	agg.Refresh(t.Context())
	require.Empty(t, log.changed(), "the first read of a row has no earlier status to change from")

	agg.PollCI(t.Context())

	got := log.changed()
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.ForgeForgejo, got[0].Forge)
	assert.Equal(t, "o/a", got[0].Repo)
	assert.Equal(t, "main", got[0].Branch)
	assert.Equal(t, dashboard.MainBranchRunning, got[0].From)
	assert.Equal(t, dashboard.MainBranchPassed, got[0].To)
	assert.Equal(t, dashboard.BranchSourcePoll, got[0].Source)
	assert.False(t, got[0].At.IsZero())
}

// A webhook's scoped refresh that changes the status names the webhook.
func TestAggregator_RefreshRepo_RecordsABranchStatusChangeFromAWebhook(t *testing.T) {
	t.Parallel()
	log := &branchStatusLog{}
	polled, current := branchRows(dashboard.MainBranchFailed)
	agg := dashboard.NewAggregator([]dashboard.Source{newForgejoBranchSource(polled, current)}, dashboard.WithBranchStatusRecorder(log))
	agg.Refresh(t.Context())

	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeForgejo, "o", "a", "o/a"))

	got := log.changed()
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.MainBranchFailed, got[0].To)
	assert.Equal(t, dashboard.BranchSourceWebhook, got[0].Source)
}

// Only the status counts: a read that leaves it alone writes nothing, however
// often a poll asks, so the log doesn't grow with every poll.
func TestAggregator_PollCI_RecordsNothingWhenTheStatusIsTheSame(t *testing.T) {
	t.Parallel()
	log := &branchStatusLog{}
	polled, current := branchRows(dashboard.MainBranchRunning)
	agg := dashboard.NewAggregator([]dashboard.Source{newForgejoBranchSource(polled, current)}, dashboard.WithBranchStatusRecorder(log))
	agg.Refresh(t.Context())

	agg.PollCI(t.Context())
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeForgejo, "o", "a", "o/a"))

	assert.Empty(t, log.changed())
}
