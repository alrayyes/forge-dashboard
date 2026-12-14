package dashboard_test

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// closedReadingSource is a source that can also say what closed since a time.
type closedReadingSource struct {
	*fakeSource

	issues []dashboard.ClosedIssue

	mu    sync.Mutex
	repos []string
}

func (s *closedReadingSource) ReadClosedIssues(_ context.Context, repos []string, _ time.Time) ([]dashboard.ClosedIssue, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.repos = repos

	return s.issues, nil
}

func (s *closedReadingSource) askedRepos() []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.repos
}

func newClosedReadingAggregator(t *testing.T) (*dashboard.Aggregator, *closedReadingSource) {
	t.Helper()

	src := &closedReadingSource{
		fakeSource: &fakeSource{result: dashboard.Result{
			Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 2},
			Repos: []dashboard.Repo{
				{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a"},
				{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/b"},
			},
		}},
		issues: []dashboard.ClosedIssue{{
			Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 4,
			ClosedAt: time.Now().Add(-time.Hour), CloseReason: dashboard.CloseCompleted,
		}},
	}
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	return agg, src
}

func TestAggregator_PollClosedIssues_RecordsWhatTheSourceRead(t *testing.T) {
	t.Parallel()

	agg, _ := newClosedReadingAggregator(t)
	var ledger dashboard.ClosedIssues

	agg.PollClosedIssues(t.Context(), &ledger)

	assert.Len(t, ledger.List(time.Now()), 1)
}

func TestAggregator_PollClosedIssues_AsksForTheReposOfTheForge(t *testing.T) {
	t.Parallel()

	agg, src := newClosedReadingAggregator(t)
	var ledger dashboard.ClosedIssues

	agg.PollClosedIssues(t.Context(), &ledger)

	assert.ElementsMatch(t, []string{"alrayyes/a", "alrayyes/b"}, src.askedRepos())
}

func TestAggregator_PollClosedIssues_BeforeAnyRepoIsKnown_ReadsNothing(t *testing.T) {
	t.Parallel()

	src := &closedReadingSource{fakeSource: &fakeSource{result: dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
	}}}
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	var ledger dashboard.ClosedIssues

	agg.PollClosedIssues(t.Context(), &ledger)

	_, read := ledger.Since(dashboard.ForgeGitHub, time.Now())
	assert.False(t, read)
}

func TestService_SetClosedIssues_ThenEnsure_PollsTheSources(t *testing.T) {
	t.Parallel()

	src := &closedReadingSource{
		fakeSource: &fakeSource{result: dashboard.Result{
			Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
			Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "alrayyes/a"}},
		}},
		issues: []dashboard.ClosedIssue{{
			Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 4,
			ClosedAt: time.Now().Add(-time.Hour), CloseReason: dashboard.CloseCompleted,
		}},
	}
	var ledger dashboard.ClosedIssues
	m := dashboard.NewService(time.Hour)
	t.Cleanup(m.Stop)
	m.SetClosedIssues(&ledger, 10*time.Millisecond)

	m.Ensure(t.Context(), []dashboard.Source{src})

	assert.Eventually(t, func() bool { return len(ledger.List(time.Now())) == 1 }, time.Second, 5*time.Millisecond)
}

func TestService_SetClosedIssues_ReadsOnceAtStartWithoutWaitingForTheInterval(t *testing.T) {
	t.Parallel()

	agg, _ := newClosedReadingAggregator(t)
	var ledger dashboard.ClosedIssues
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)

	go agg.RunClosedIssues(ctx, &ledger, time.Hour)

	assert.Eventually(t, func() bool { return len(ledger.List(time.Now())) == 1 }, time.Second, 5*time.Millisecond)
}

// failsOnce is a closed-reading source whose first read fails.
type failsOnce struct {
	*closedReadingSource

	mu    sync.Mutex
	tried bool
}

func (s *failsOnce) ReadClosedIssues(ctx context.Context, repos []string, since time.Time) ([]dashboard.ClosedIssue, error) {
	s.mu.Lock()
	first := !s.tried
	s.tried = true
	s.mu.Unlock()
	if first {
		return nil, errReadFailed
	}

	return s.closedReadingSource.ReadClosedIssues(ctx, repos, since)
}

var errReadFailed = errors.New("the forge is down")

func TestAggregator_RunClosedIssues_AFailedFirstReadIsRetriedLongBeforeTheInterval(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		_, src := newClosedReadingAggregator(t)
		flaky := &failsOnce{closedReadingSource: src}
		agg := dashboard.NewAggregator([]dashboard.Source{flaky})
		agg.Refresh(t.Context())
		var ledger dashboard.ClosedIssues
		ctx, cancel := context.WithCancel(t.Context())
		go agg.RunClosedIssues(ctx, &ledger, time.Hour)

		time.Sleep(5 * time.Minute)
		synctest.Wait()
		cancel()
		synctest.Wait()

		assert.Len(t, ledger.List(time.Now()), 1)
	})
}

func TestAggregator_PollClosedIssues_AnIssueOpenAgainSinceItsCloseIsNotKept(t *testing.T) {
	t.Parallel()

	agg, src := newClosedReadingAggregator(t)
	src.result.Issues = []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 4, UpdatedAt: time.Now()}}
	agg.Refresh(t.Context())
	var ledger dashboard.ClosedIssues

	agg.PollClosedIssues(t.Context(), &ledger)

	assert.Empty(t, ledger.List(time.Now()))
}

// alwaysFails is a closed-reading source whose every read fails and is counted.
type alwaysFails struct {
	*closedReadingSource

	calls atomic.Int32
}

func (s *alwaysFails) ReadClosedIssues(context.Context, []string, time.Time) ([]dashboard.ClosedIssue, error) {
	s.calls.Add(1)

	return nil, errReadFailed
}

func TestAggregator_RunClosedIssues_TheRetryWaitGrowsWhileTheForgeKeepsFailing(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		_, base := newClosedReadingAggregator(t)
		dead := &alwaysFails{closedReadingSource: base}
		agg := dashboard.NewAggregator([]dashboard.Source{dead})
		agg.Refresh(t.Context())
		var ledger dashboard.ClosedIssues
		ctx, cancel := context.WithCancel(t.Context())
		go agg.RunClosedIssues(ctx, &ledger, time.Hour)

		time.Sleep(10 * time.Minute)
		synctest.Wait()
		cancel()
		synctest.Wait()

		assert.EqualValues(t, 4, dead.calls.Load())
	})
}

func TestAggregator_PollClosedIssues_ReportsSettledWhenEveryForgeWasRead(t *testing.T) {
	t.Parallel()

	agg, _ := newClosedReadingAggregator(t)

	assert.True(t, agg.PollClosedIssues(t.Context(), &dashboard.ClosedIssues{}))
}

func TestAggregator_PollClosedIssues_ReportsUnsettledWhenAReadFailed(t *testing.T) {
	t.Parallel()

	_, base := newClosedReadingAggregator(t)
	agg := dashboard.NewAggregator([]dashboard.Source{&alwaysFails{closedReadingSource: base}})
	agg.Refresh(t.Context())

	assert.False(t, agg.PollClosedIssues(t.Context(), &dashboard.ClosedIssues{}))
}

func TestAggregator_PollClosedIssues_ReportsUnsettledWhenNoRepoIsKnownYet(t *testing.T) {
	t.Parallel()

	agg := dashboard.NewAggregator([]dashboard.Source{&closedReadingSource{fakeSource: &fakeSource{}}})

	assert.False(t, agg.PollClosedIssues(t.Context(), &dashboard.ClosedIssues{}))
}
