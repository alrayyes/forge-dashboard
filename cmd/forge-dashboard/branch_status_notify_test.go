package main

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type notifierSpy struct {
	got chan dashboard.BranchStatusChange
	err chan error
}

func (s notifierSpy) BranchStatusChanged(ctx context.Context, c dashboard.BranchStatusChange) {
	time.Sleep(50 * time.Millisecond) // the caller cancels meanwhile
	s.err <- ctx.Err()
	s.got <- c
}

func TestBranchStatusNotify_ChangeIsRecordedAndHandedToTheNotifierAfterTheCallerIsDone(t *testing.T) {
	t.Parallel()
	events := &captured{}
	spy := notifierSpy{got: make(chan dashboard.BranchStatusChange, 1), err: make(chan error, 1)}
	callerCtx, cancel := context.WithCancel(t.Context())
	change := dashboard.BranchStatusChange{
		At: time.Now(), Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: "main",
		From: dashboard.MainBranchPassed, To: dashboard.MainBranchFailed,
	}

	branchStatusNotify{events: branchStatusEvents{events}, notifier: spy}.RecordBranchStatusChange(callerCtx, change)
	cancel()

	select {
	case got := <-spy.got:
		assert.Equal(t, change, got)
	case <-time.After(5 * time.Second):
		t.Fatal("the notifier was never told")
	}
	require.NoError(t, <-spy.err, "a notification outlives the request that caused it")
	require.Len(t, events.events, 1)
}

func TestBranchStatusNotify_WithoutANotifierOnlyRecords(t *testing.T) {
	t.Parallel()
	events := &captured{}

	branchStatusNotify{events: branchStatusEvents{events}}.RecordBranchStatusChange(t.Context(), dashboard.BranchStatusChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: "main", From: dashboard.MainBranchPassed, To: dashboard.MainBranchFailed,
	})

	assert.Len(t, events.events, 1)
}
