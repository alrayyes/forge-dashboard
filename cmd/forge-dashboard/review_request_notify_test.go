package main

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type reviewSpy struct {
	got     chan dashboard.ReviewRequest
	err     chan error
	release chan struct{}
}

func (s reviewSpy) ReviewRequested(ctx context.Context, r dashboard.ReviewRequest) {
	if s.release != nil {
		<-s.release
	} else {
		time.Sleep(50 * time.Millisecond) // the caller cancels meanwhile
	}
	s.err <- ctx.Err()
	s.got <- r
}

func TestReviewRequestNotify_TheNotifierRunsAfterTheCallerIsDone(t *testing.T) {
	t.Parallel()
	spy := reviewSpy{got: make(chan dashboard.ReviewRequest, 1), err: make(chan error, 1)}
	callerCtx, cancel := context.WithCancel(t.Context())
	request := dashboard.ReviewRequest{At: time.Now(), Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 3, Reviewer: "me"}

	newReviewRequestNotify(spy).RecordReviewRequest(callerCtx, request)
	cancel()

	select {
	case got := <-spy.got:
		assert.Equal(t, request, got)
	case <-time.After(5 * time.Second):
		t.Fatal("the notifier was never told")
	}
	require.NoError(t, <-spy.err, "a notification outlives the request that caused it")
}

func TestReviewRequestNotify_DropsARoundWhenTooManyAreInFlight(t *testing.T) {
	t.Parallel()
	spy := reviewSpy{
		got: make(chan dashboard.ReviewRequest, 2*maxNotifySends), err: make(chan error, 2*maxNotifySends),
		release: make(chan struct{}),
	}
	n := newReviewRequestNotify(spy)

	for range maxNotifySends + 3 {
		n.RecordReviewRequest(t.Context(), dashboard.ReviewRequest{Repo: "o/r"})
	}
	close(spy.release)

	require.Eventually(t, func() bool { return len(spy.got) == maxNotifySends }, 5*time.Second, 10*time.Millisecond)
	time.Sleep(50 * time.Millisecond)
	assert.Len(t, spy.got, maxNotifySends)
}
