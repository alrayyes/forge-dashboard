package dashboard_test

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// assertFailure checks got against want, whose At is any time since since: the
// board stamps its reads with the wall clock, as it does staleSince.
func assertFailure(t *testing.T, since time.Time, want dashboard.ForgeFailure, got *dashboard.ForgeFailure) {
	t.Helper()

	require.NotNil(t, got)
	assert.WithinRange(t, got.At, since, time.Now())
	want.At = got.At
	assert.Equal(t, want, *got)
}

// The details behind the banner (#4977): how the last refresh failed, how many
// in a row have, and when the forge's rows were last read.
func TestAggregator_AFailedReadSaysHowItFailed(t *testing.T) {
	t.Parallel()

	src := &answeringBadly{}
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	readAt := agg.Get().GeneratedAt
	assert.Nil(t, health(agg.Get(), dashboard.ForgeGitHub).Failure, "a good read has no failure")

	src.set(dashboard.ForgeErrorUnreachable)

	for consecutive := 1; consecutive <= 2; consecutive++ {
		since := time.Now()
		agg.Refresh(t.Context())
		assertFailure(t, since, dashboard.ForgeFailure{
			Path: dashboard.FetchPathError, Request: dashboard.FailedRequestRefresh, Consecutive: consecutive, LastReadAt: &readAt,
		}, health(agg.Get(), dashboard.ForgeGitHub).Failure)
	}

	src.set("")
	agg.Refresh(t.Context())
	assert.Nil(t, health(agg.Get(), dashboard.ForgeGitHub).Failure, "the next good read removes it")
}

func TestAggregator_AForgeNeverReadHasNoLastRead(t *testing.T) {
	t.Parallel()

	agg := dashboard.NewAggregator([]dashboard.Source{failingSource{dashboard.ForgeGitHub, dashboard.ForgeErrorUnreachable}})
	agg.Refresh(t.Context())

	failure := health(agg.Get(), dashboard.ForgeGitHub).Failure
	require.NotNil(t, failure)
	assert.Equal(t, 1, failure.Consecutive)
	assert.Nil(t, failure.LastReadAt)
}

// A pass that is held below the threshold still says it missed, and which way.
func TestAggregator_HeldPassesSayTheyMissedTheDeadlineOrWereSkipped(t *testing.T) {
	t.Parallel()

	agg, src, timers := slowForge(t)
	readAt := agg.Get().GeneratedAt

	since := time.Now()
	missOnce(t, agg, src, timers)
	missed := health(agg.Get(), dashboard.ForgeGitHub)
	require.True(t, missed.Reachable)
	assertFailure(t, since, dashboard.ForgeFailure{
		Path: dashboard.FetchPathDeadline, Request: dashboard.FailedRequestRefresh, Consecutive: 1, LastReadAt: &readAt,
	}, missed.Failure)

	since = time.Now()
	agg.Refresh(t.Context())
	skipped := health(agg.Get(), dashboard.ForgeGitHub)
	require.True(t, skipped.Reachable)
	assertFailure(t, since, dashboard.ForgeFailure{
		Path: dashboard.FetchPathSkipped, Request: dashboard.FailedRequestRefresh, Consecutive: 2, LastReadAt: &readAt,
	}, skipped.Failure)

	agg.Refresh(t.Context())
	down := health(agg.Get(), dashboard.ForgeGitHub)
	require.False(t, down.Reachable)
	require.NotNil(t, down.Failure)
	assert.Equal(t, 3, down.Failure.Consecutive)
}

// failsFull is a source whose full reads can be made to fail while its scoped
// reads go on working.
type failsFull struct {
	*fakeRepoRefresherSource

	down atomic.Bool
}

func (s *failsFull) Fetch(ctx context.Context) dashboard.Result {
	if s.down.Load() {
		return dashboard.Result{Health: dashboard.ForgeHealth{
			Forge: dashboard.ForgeGitHub, ErrorKind: dashboard.ForgeErrorUnreachable,
		}}
	}

	return s.fakeRepoRefresherSource.Fetch(ctx)
}

// A webhook refresh brings the rows up to date, but says nothing about the full
// refresh, which is still failing.
func TestAggregator_WebhookRefreshesKeepTheFullRefreshFailure(t *testing.T) {
	t.Parallel()

	src := &failsFull{fakeRepoRefresherSource: newFakeRepoRefresherSource()}
	src.setRepo("o/a", nil)
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	src.down.Store(true)
	agg.Refresh(t.Context())

	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "a", "o/a"))

	h := health(agg.Get(), dashboard.ForgeGitHub)
	require.True(t, h.Reachable, "every repository is current again")
	require.NotNil(t, h.Failure)
	assert.Equal(t, dashboard.FetchPathError, h.Failure.Path)
}

// spent is a source whose one read ends with its budget gone.
type spent struct {
	resetsAt time.Time
	calls    atomic.Int32
}

func (s *spent) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *spent) Fetch(context.Context) dashboard.Result {
	s.calls.Add(1)

	return dashboard.Result{Health: dashboard.ForgeHealth{
		Forge: dashboard.ForgeGitHub, ErrorKind: dashboard.ForgeErrorRateLimited,
		RateLimitGraphQL: &dashboard.RateLimit{Limit: 5000, ResetsAt: s.resetsAt},
	}}
}

// A pass that doesn't ask has nothing new to say about the failure.
func TestAggregator_APassThatDoesNotAskKeepsTheFailure(t *testing.T) {
	t.Parallel()

	timers := newFakeTimers()
	src := &spent{resetsAt: timers.Now().Add(time.Hour)}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(timers.Now))
	agg.Refresh(t.Context())
	first := health(agg.Get(), dashboard.ForgeGitHub).Failure
	require.NotNil(t, first)

	timers.Advance(time.Minute)
	agg.Refresh(t.Context())

	require.EqualValues(t, 1, src.calls.Load(), "the spent budget keeps the forge from being asked")
	assert.Equal(t, first, health(agg.Get(), dashboard.ForgeGitHub).Failure)
}

// reporting is a source whose failed read says which request failed and how.
type reporting struct{ failed *dashboard.RequestFailure }

func (s *reporting) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *reporting) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, ErrorKind: dashboard.ForgeErrorUnreachable},
		Failed: s.failed,
	}
}

// What the source knows of the request and the fault goes on the failure.
func TestAggregator_AFailedReadSaysWhatWasAskedAndTheFault(t *testing.T) {
	t.Parallel()

	for _, tc := range []dashboard.RequestFailure{
		{Request: dashboard.FailedRequestListing, Fault: dashboard.FaultDNS},
		{Request: dashboard.FailedRequestQuerying},
	} {
		agg := dashboard.NewAggregator([]dashboard.Source{&reporting{failed: &tc}})
		agg.Refresh(t.Context())

		failure := health(agg.Get(), dashboard.ForgeGitHub).Failure
		require.NotNil(t, failure)
		assert.Equal(t, tc.Request, failure.Request)
		assert.Equal(t, tc.Fault, failure.Fault)
	}
}

// A deadline or a skipped pass has no response to class, so it carries no
// request or fault of a read that is still running and may fail later.
func TestAggregator_ADeadlineAndASkippedPassHaveNoFault(t *testing.T) {
	t.Parallel()

	agg, src, timers := slowForge(t)
	src.mu.Lock()
	src.failed = &dashboard.RequestFailure{Request: dashboard.FailedRequestListing, Fault: dashboard.FaultTimeout}
	src.mu.Unlock()

	missOnce(t, agg, src, timers)
	for _, path := range []dashboard.FetchPath{dashboard.FetchPathDeadline, dashboard.FetchPathSkipped} {
		failure := health(agg.Get(), dashboard.ForgeGitHub).Failure
		require.NotNil(t, failure)
		assert.Equal(t, path, failure.Path)
		assert.Equal(t, dashboard.FailedRequestRefresh, failure.Request)
		assert.Empty(t, failure.Fault)

		agg.Refresh(t.Context())
	}
}

// A source that fails without saying what it asked is a failure of the whole
// refresh, never an empty request.
func TestAggregator_AFailedReadWithNoRequestIsTheWholeRefresh(t *testing.T) {
	t.Parallel()

	agg := dashboard.NewAggregator([]dashboard.Source{&reporting{failed: &dashboard.RequestFailure{Fault: dashboard.FaultTimeout}}})
	agg.Refresh(t.Context())

	failure := health(agg.Get(), dashboard.ForgeGitHub).Failure
	require.NotNil(t, failure)
	assert.Equal(t, dashboard.FailedRequestRefresh, failure.Request)
	assert.Equal(t, dashboard.FaultTimeout, failure.Fault)
}

// timesOutAfterOneRead answers well once, then every read ends in a timeout
// with no response.
type timesOutAfterOneRead struct{ calls atomic.Int32 }

func (s *timesOutAfterOneRead) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *timesOutAfterOneRead) Fetch(context.Context) dashboard.Result {
	if s.calls.Add(1) == 1 {
		return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}}
	}

	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, ErrorKind: dashboard.ForgeErrorUnreachable},
		Failed: &dashboard.RequestFailure{Request: dashboard.FailedRequestQuerying, Fault: dashboard.FaultTimeout},
	}
}

// One timeout with no response is held like a 5xx: the forge stays reachable,
// and the failure still says it happened and how many in a row (#4977).
func TestAggregator_AHeldTimeoutKeepsTheForgeReachableAndCountsTheFailure(t *testing.T) {
	t.Parallel()

	agg := dashboard.NewAggregator([]dashboard.Source{&timesOutAfterOneRead{}})
	agg.Refresh(t.Context())
	agg.Refresh(t.Context())

	held := health(agg.Get(), dashboard.ForgeGitHub)
	require.True(t, held.Reachable)
	require.NotNil(t, held.Failure)
	assert.Equal(t, 1, held.Failure.Consecutive)
	assert.Equal(t, dashboard.FaultTimeout, held.Failure.Fault)

	agg.Refresh(t.Context())
	agg.Refresh(t.Context())

	assert.False(t, health(agg.Get(), dashboard.ForgeGitHub).Reachable, "the third in a row surfaces")
}
