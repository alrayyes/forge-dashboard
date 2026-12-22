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
	got      chan dashboard.BranchStatusChange
	err      chan error
	observed chan dashboard.BranchStatusChange
	release  chan struct{}
}

func (s notifierSpy) Observe(c dashboard.BranchStatusChange) func(context.Context) {
	if s.observed != nil {
		s.observed <- c
	}

	return func(ctx context.Context) {
		if s.release != nil {
			<-s.release
		} else {
			time.Sleep(50 * time.Millisecond) // the caller cancels meanwhile
		}
		s.err <- ctx.Err()
		s.got <- c
	}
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

	newBranchStatusNotify(branchStatusEvents{events}, spy).RecordBranchStatusChange(callerCtx, change)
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

func TestBranchStatusNotify_ChangesAreObservedInOrderBeforeAnySendRuns(t *testing.T) {
	t.Parallel()
	events := &captured{}
	spy := notifierSpy{
		got: make(chan dashboard.BranchStatusChange, 2), err: make(chan error, 2),
		observed: make(chan dashboard.BranchStatusChange, 2), release: make(chan struct{}),
	}
	r := newBranchStatusNotify(branchStatusEvents{events}, spy)
	red := dashboard.BranchStatusChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: "main", From: dashboard.MainBranchPassed, To: dashboard.MainBranchFailed}
	green := red
	green.From, green.To = dashboard.MainBranchFailed, dashboard.MainBranchPassed

	r.RecordBranchStatusChange(t.Context(), red)
	r.RecordBranchStatusChange(t.Context(), green)

	assert.Equal(t, red, <-spy.observed, "seen by the time the call returns, in order")
	assert.Equal(t, green, <-spy.observed)
	close(spy.release)
}

func TestBranchStatusNotify_DropsARoundWhenTooManyAreInFlight(t *testing.T) {
	t.Parallel()
	spy := notifierSpy{
		got: make(chan dashboard.BranchStatusChange, 2*maxNotifySends), err: make(chan error, 2*maxNotifySends),
		release: make(chan struct{}),
	}
	r := newBranchStatusNotify(branchStatusEvents{&captured{}}, spy)
	c := dashboard.BranchStatusChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: "main", From: dashboard.MainBranchPassed, To: dashboard.MainBranchFailed}

	for range maxNotifySends + 3 {
		r.RecordBranchStatusChange(t.Context(), c)
	}
	close(spy.release)

	require.Eventually(t, func() bool { return len(spy.got) == maxNotifySends }, 5*time.Second, 10*time.Millisecond)
	time.Sleep(50 * time.Millisecond)
	assert.Len(t, spy.got, maxNotifySends)
}
