package dashboard_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// branchLog is a writeLog that also takes the default-branch status changes.
type branchLog struct {
	writeLog

	changes []dashboard.BranchStatusChange
}

func (l *branchLog) RecordBranchStatus(_ context.Context, c dashboard.BranchStatusChange) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.changes = append(l.changes, c)
}

func (l *branchLog) seen() []dashboard.BranchStatusChange {
	l.mu.Lock()
	defer l.mu.Unlock()

	return append([]dashboard.BranchStatusChange(nil), l.changes...)
}

func loggedBranches(t *testing.T) (*dashboard.Aggregator, *branchLog) {
	t.Helper()
	log := &branchLog{}
	src := newBranchRefreshingSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithAutomationWriteRecorder(log))
	agg.Refresh(t.Context())

	return agg, log
}

func TestAggregator_ABranchStatusChangeFromAWebhookReadIsLogged(t *testing.T) {
	t.Parallel()
	agg, log := loggedBranches(t)

	refreshA(t, agg)

	got := log.seen()
	require.Len(t, got, 1, "the first full read has no old status to change from")
	assert.Equal(t, dashboard.MainBranchFailed, got[0].From)
	assert.Equal(t, dashboard.MainBranchPassed, got[0].To)
	assert.Equal(t, dashboard.BranchSourceWebhook, got[0].Source)
	assert.Equal(t, "alrayyes/a", got[0].Repo)
	assert.Equal(t, dashboard.ForgeGitHub, got[0].Forge)
	assert.False(t, got[0].Discarded)
	assert.False(t, got[0].ObservedAt.IsZero(), "the read that said so began at a time")
}

func TestAggregator_ARepeatedReadOfTheSameStatusLogsNothing(t *testing.T) {
	t.Parallel()
	agg, log := loggedBranches(t)

	refreshA(t, agg)
	refreshA(t, agg)

	assert.Len(t, log.seen(), 1)
}

func TestAggregator_ABranchStatusChangeFromAPollReadSaysSo(t *testing.T) {
	t.Parallel()
	agg, log := loggedBranches(t)

	require.True(t, agg.RefreshRepo(apistats.WithKind(t.Context(), apistats.KindCIPoll), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a"))

	got := log.seen()
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.BranchSourcePoll, got[0].Source)
}

func TestAggregator_AFullReadAWebhookReadOvertookIsLoggedAsDiscarded(t *testing.T) {
	t.Parallel()
	log := &branchLog{}
	src := &gatedBranchSource{branchRefreshingSource: newBranchRefreshingSource()}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithAutomationWriteRecorder(log))
	agg.Refresh(t.Context())

	// The full read answers "failed" and is held on its way back.
	finish := src.startFullRead(t, agg)
	// A webhook read that began later says "passed" and lands first.
	refreshA(t, agg)
	finish()

	assert.Equal(t, dashboard.MainBranchPassed, branchStatuses(agg.Get())["alrayyes/a"])
	got := log.seen()
	require.Len(t, got, 2, "the webhook's change, then the full read's dropped answer")
	assert.False(t, got[0].Discarded)
	require.True(t, got[1].Discarded)
	assert.Equal(t, dashboard.MainBranchPassed, got[1].From, "what the board held")
	assert.Equal(t, dashboard.MainBranchFailed, got[1].To, "what the dropped read said")
	assert.Equal(t, dashboard.BranchSourceRefresh, got[1].Source)
	assert.False(t, got[1].HeldObservedAt.IsZero(), "the webhook read that won began at a time")
}

func TestAggregator_AChangeNamesTheReadThatWroteTheRowItReplaced(t *testing.T) {
	t.Parallel()
	log := &branchLog{}
	src := newBranchRefreshingSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithAutomationWriteRecorder(log))
	agg.Refresh(t.Context())
	refreshA(t, agg) // the webhook writes a's row: failed to passed

	src.mu.Lock()
	src.polled["alrayyes/a"] = dashboard.MainBranchFailed
	src.polled["alrayyes/b"] = dashboard.MainBranchPassed
	src.mu.Unlock()
	agg.Refresh(t.Context())

	byRepo := map[string]dashboard.BranchStatusChange{}
	for _, c := range log.seen()[1:] {
		byRepo[c.Repo] = c
	}
	require.Contains(t, byRepo, "alrayyes/a")
	require.Contains(t, byRepo, "alrayyes/b")
	assert.False(t, byRepo["alrayyes/a"].HeldObservedAt.IsZero(), "a's old row came from a webhook read that began at a time")
	assert.True(t, byRepo["alrayyes/b"].HeldObservedAt.IsZero(), "b's old row came from a full read, which says nothing")
	assert.True(t, byRepo["alrayyes/a"].ObservedAt.IsZero(), "a full read has no start time to give")

	src.mu.Lock()
	src.polled["alrayyes/a"] = dashboard.MainBranchPassed
	src.mu.Unlock()
	agg.Refresh(t.Context())

	got := log.seen()
	last := got[len(got)-1]
	assert.Equal(t, "alrayyes/a", last.Repo)
	assert.True(t, last.HeldObservedAt.IsZero(), "the full read wrote the row it now replaces, so its time is gone")
}
