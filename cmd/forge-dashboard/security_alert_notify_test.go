package main

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type alertSpy struct {
	got     chan dashboard.SecurityAlert
	err     chan error
	release chan struct{}
}

func (s alertSpy) SecurityAlert(ctx context.Context, a dashboard.SecurityAlert) {
	if s.release != nil {
		<-s.release
	} else {
		time.Sleep(50 * time.Millisecond) // the caller cancels meanwhile
	}
	err := ctx.Err()
	if _, ok := ctx.Deadline(); !ok && err == nil {
		err = errors.New("the send has no timeout")
	}
	s.err <- err
	s.got <- a
}

func TestSecurityAlertNotify_TheNotifierRunsAfterTheCallerIsDone(t *testing.T) {
	t.Parallel()
	spy := alertSpy{got: make(chan dashboard.SecurityAlert, 1), err: make(chan error, 1)}
	callerCtx, cancel := context.WithCancel(t.Context())
	alert := dashboard.SecurityAlert{At: time.Now(), Forge: dashboard.ForgeGitHub, Repo: "o/r", New: 2, Severity: dashboard.SeverityHigh}

	newSecurityAlertNotify(spy).RecordSecurityAlert(callerCtx, alert)
	cancel()

	select {
	case got := <-spy.got:
		assert.Equal(t, alert, got)
	case <-time.After(5 * time.Second):
		t.Fatal("the notifier was never told")
	}
	require.NoError(t, <-spy.err, "a notification outlives the request that caused it")
}

func TestSecurityAlertNotify_DropsARoundWhenTooManyAreInFlight(t *testing.T) {
	t.Parallel()
	spy := alertSpy{
		got: make(chan dashboard.SecurityAlert, 2*maxNotifySends), err: make(chan error, 2*maxNotifySends),
		release: make(chan struct{}),
	}
	n := newSecurityAlertNotify(spy)

	for range maxNotifySends + 3 {
		n.RecordSecurityAlert(t.Context(), dashboard.SecurityAlert{Repo: "o/r"})
	}
	close(spy.release)

	require.Eventually(t, func() bool { return len(spy.got) == maxNotifySends }, 5*time.Second, 10*time.Millisecond)
	time.Sleep(50 * time.Millisecond)
	assert.Len(t, spy.got, maxNotifySends)
}
