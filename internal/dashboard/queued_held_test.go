package dashboard_test

import (
	"context"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// heldSource answers every fetch with whatever it was last given.
type heldSource struct {
	forge   dashboard.Forge
	updates atomic.Int32

	mu  sync.Mutex
	res dashboard.Result
}

func (s *heldSource) Forge() dashboard.Forge { return s.forge }

func (s *heldSource) Fetch(context.Context) dashboard.Result {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.res
}

func (s *heldSource) answer(res dashboard.Result) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.res = res
}

func (s *heldSource) UpdateBranch(context.Context, string, string, int) (bool, error) {
	s.updates.Add(1)

	return false, nil
}

// upToDate is a good read of repo with #10 up to date.
func (s *heldSource) upToDate(repo string) dashboard.Result {
	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: s.forge, Reachable: true, RepoCount: 1},
		Repos:        []dashboard.Repo{{Forge: s.forge, FullName: repo}},
		PullRequests: []dashboard.PullRequest{{Forge: s.forge, Repo: repo, Number: 10}},
	}
}

// behind is a good read of repo in which #10 has fallen behind.
func (s *heldSource) behind(repo string) dashboard.Result {
	res := s.upToDate(repo)
	res.PullRequests[0].Behind = true
	res.PullRequests[0].MergeStatus = dashboard.MergeMergeable

	return res
}

// unread is an answer that could not read the given parts of o/r.
func (s *heldSource) unread(failed dashboard.FailedRepo) dashboard.Result {
	res := s.upToDate("o/r")
	res.PullRequests = nil
	failed.FullName = "o/r"
	res.FailedRepos = []dashboard.FailedRepo{failed}

	return res
}

func (s *heldSource) down(kind dashboard.ForgeErrorKind) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: s.forge, Reachable: false, ErrorKind: kind}}
}

// refreshingSource also answers a webhook's one-repo read, from the same answer.
type refreshingSource struct{ *heldSource }

func (s refreshingSource) FetchRepo(ctx context.Context, _, _, _ string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	res := s.Fetch(ctx)

	return res.PullRequests, res.Issues, nil
}

type heldQueue struct {
	agg   *dashboard.Aggregator
	store *settings.Store
	clock *fakeClock
}

func newHeldQueue(t *testing.T, src dashboard.Source) heldQueue {
	t.Helper()

	q := heldQueue{
		store: openQueueStore(t, filepath.Join(t.TempDir(), "app.db")),
		clock: &fakeClock{t: time.Now().UTC()},
	}

	return q.restart(src)
}

// restart is q as a new process finds it: the same queue, nothing read yet.
func (q heldQueue) restart(src dashboard.Source) heldQueue {
	q.agg = dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithQueuedActionBuffer(0), dashboard.WithClock(q.clock.now))
	q.agg.EnableQueuedActions(q.store)

	return q
}

// run queues an update of #10 in repo that came due ago, runs the queue and
// returns what became of it.
func (q heldQueue) run(t *testing.T, forge dashboard.Forge, repo string, ago time.Duration) dashboard.QueuedAction {
	t.Helper()

	now := q.clock.now()
	_, _, err := q.store.EnqueueQueuedAction(t.Context(), dashboard.QueuedAction{
		Action: dashboard.ActionUpdateBranch, Forge: forge, Repo: repo, Number: 10,
		Status: dashboard.QueuedWaiting, RunAt: now.Add(-ago), CreatedAt: now.Add(-ago - time.Minute),
	})
	require.NoError(t, err)

	return q.process(t)
}

// retry runs the queue again once a waiting action's next try is due.
func (q heldQueue) retry(t *testing.T) dashboard.QueuedAction {
	t.Helper()

	q.clock.advance(6 * time.Minute)

	return q.process(t)
}

func (q heldQueue) process(t *testing.T) dashboard.QueuedAction {
	t.Helper()

	q.agg.ProcessQueuedActions(t.Context())

	items, err := q.store.QueuedActions(t.Context())
	require.NoError(t, err)
	require.Len(t, items, 1)

	return items[0]
}

// assertActionsOpen checks a person can still act on forge's rows.
func assertActionsOpen(t *testing.T, q heldQueue, forge dashboard.Forge) {
	t.Helper()

	h := health(q.agg.Get(), forge)
	assert.True(t, dashboard.ClaimOf(dashboard.ClaimAction, h, true).ActionsOpen, "a person's row actions stay open")
}

func assertKeptWaiting(t *testing.T, got dashboard.QueuedAction) {
	t.Helper()

	assert.Equal(t, dashboard.QueuedWaiting, got.Status, got.Message)
	assert.True(t, got.RunAt.After(time.Now()), "not moved to a later try")
}

// A forge's own 5xx is held back for a pass or two, so the board keeps the rows
// it had and says nothing. A queued action is not decided from them (#5143).
func TestAggregator_AQueuedActionIsNotDecidedFromRowsHeldAfterAFailedRead(t *testing.T) {
	t.Parallel()

	held := func(t *testing.T) (*heldSource, heldQueue) {
		t.Helper()
		src := &heldSource{forge: dashboard.ForgeForgejo}
		src.answer(src.upToDate("o/r"))
		q := newHeldQueue(t, src)
		q.agg.Refresh(t.Context())
		src.answer(src.down(dashboard.ForgeErrorUpstream))

		return src, q
	}

	t.Run("and stays queued", func(t *testing.T) {
		t.Parallel()
		src, q := held(t)

		got := q.run(t, src.forge, "o/r", time.Minute)

		assert.True(t, health(q.agg.Get(), src.forge).Reachable, "the rows are held, not shown as down")
		assertKeptWaiting(t, got)
		assert.Zero(t, src.updates.Load())
	})

	t.Run("and is given up an hour after it came due", func(t *testing.T) {
		t.Parallel()
		src, q := held(t)

		got := q.run(t, src.forge, "o/r", time.Hour)

		assert.Equal(t, dashboard.QueuedFailed, got.Status)
		assert.Equal(t, "The forge answered with an error. Try again in a moment.", got.Message)
	})

	t.Run("while a person's row actions stay open", func(t *testing.T) {
		t.Parallel()
		src, q := held(t)

		q.run(t, src.forge, "o/r", time.Minute)

		assertActionsOpen(t, q, src.forge)
	})
}

// A server error that is shown on the board is still an answer.
func TestAggregator_AQueuedActionGivenUpOnAShownServerErrorSaysSo(t *testing.T) {
	t.Parallel()
	src := &heldSource{forge: dashboard.ForgeForgejo}
	src.answer(src.down(dashboard.ForgeErrorUpstream))
	q := newHeldQueue(t, src)

	got := q.run(t, src.forge, "o/r", time.Hour)

	assert.Equal(t, "The forge answered with an error. Try again in a moment.", got.Message)
}

// A repo whose pull requests could not be read keeps its old rows, or has none.
// Neither says what the pull request is now (#5143).
func TestAggregator_AQueuedActionOnARepoThatWasNotReadWaits(t *testing.T) {
	t.Parallel()
	failed := dashboard.FailedRepo{PullRequests: true}

	t.Run("with rows carried over", func(t *testing.T) {
		t.Parallel()
		src := &heldSource{forge: dashboard.ForgeForgejo}
		src.answer(src.upToDate("o/r"))
		q := newHeldQueue(t, src)
		q.agg.Refresh(t.Context())
		src.answer(src.unread(failed))

		assertKeptWaiting(t, q.run(t, src.forge, "o/r", time.Minute))
		assert.Zero(t, src.updates.Load())
	})

	t.Run("with no rows to carry over", func(t *testing.T) {
		t.Parallel()
		src := &heldSource{forge: dashboard.ForgeForgejo}
		src.answer(src.unread(failed))
		q := newHeldQueue(t, src)

		assertKeptWaiting(t, q.run(t, src.forge, "o/r", time.Minute))
	})

	t.Run("while a person's row actions stay open", func(t *testing.T) {
		t.Parallel()
		src := &heldSource{forge: dashboard.ForgeForgejo}
		src.answer(src.unread(failed))
		q := newHeldQueue(t, src)

		q.run(t, src.forge, "o/r", time.Minute)

		assertActionsOpen(t, q, src.forge)
	})

	t.Run("and is given up an hour after it came due", func(t *testing.T) {
		t.Parallel()
		src := &heldSource{forge: dashboard.ForgeForgejo}
		src.answer(src.unread(failed))
		q := newHeldQueue(t, src)

		got := q.run(t, src.forge, "o/r", time.Hour)

		assert.Equal(t, dashboard.QueuedFailed, got.Status)
		assert.Equal(t, "The repository couldn't be read. Try again in a moment.", got.Message)
	})

	t.Run("but not when only its issues were not read", func(t *testing.T) {
		t.Parallel()
		src := &heldSource{forge: dashboard.ForgeForgejo}
		res := src.behind("o/r")
		res.FailedRepos = []dashboard.FailedRepo{{FullName: "o/r", Issues: true, MainBranch: true}}
		src.answer(res)
		q := newHeldQueue(t, src)

		got := q.run(t, src.forge, "o/r", time.Minute)

		assert.Equal(t, dashboard.QueuedDone, got.Status, got.Message)
		assert.EqualValues(t, 1, src.updates.Load())
	})
}

// A GitHub App installation that does not answer leaves the forge reachable, and
// its repos are not read (#5143).
func TestAggregator_AQueuedActionOnAFailedInstallationsRepoWaits(t *testing.T) {
	t.Parallel()

	installations := func() (*heldSource, *heldSource, *github.Multi) {
		one := &heldSource{forge: dashboard.ForgeGitHub}
		two := &heldSource{forge: dashboard.ForgeGitHub}
		one.answer(one.upToDate("one/r"))
		two.answer(two.upToDate("two/r"))

		return one, two, github.NewMulti([]github.Member{
			{ID: 1, Account: "one", Source: one},
			{ID: 2, Account: "two", Source: two},
		})
	}

	t.Run("with rows carried over", func(t *testing.T) {
		t.Parallel()
		one, two, multi := installations()
		q := newHeldQueue(t, multi)
		q.agg.Refresh(t.Context())
		two.answer(two.down(dashboard.ForgeErrorUnreachable))

		assertKeptWaiting(t, q.run(t, dashboard.ForgeGitHub, "two/r", time.Minute))
		assert.Zero(t, one.updates.Load()+two.updates.Load())
	})

	t.Run("with no rows to carry over", func(t *testing.T) {
		t.Parallel()
		_, two, multi := installations()
		two.answer(two.down(dashboard.ForgeErrorUnreachable))
		q := newHeldQueue(t, multi)

		assertKeptWaiting(t, q.run(t, dashboard.ForgeGitHub, "two/r", time.Minute))
	})

	t.Run("and is given up an hour after it came due", func(t *testing.T) {
		t.Parallel()
		_, two, multi := installations()
		two.answer(two.down(dashboard.ForgeErrorUnreachable))
		q := newHeldQueue(t, multi)

		got := q.run(t, dashboard.ForgeGitHub, "two/r", time.Hour)

		assert.Equal(t, dashboard.QueuedFailed, got.Status)
		assert.Equal(t, "The repository couldn't be read. Try again in a moment.", got.Message)
	})

	t.Run("while a person's row actions stay open", func(t *testing.T) {
		t.Parallel()
		_, two, multi := installations()
		two.answer(two.down(dashboard.ForgeErrorUnreachable))
		q := newHeldQueue(t, multi)

		q.run(t, dashboard.ForgeGitHub, "two/r", time.Minute)

		assertActionsOpen(t, q, dashboard.ForgeGitHub)
	})

	t.Run("but another installation's repo is decided", func(t *testing.T) {
		t.Parallel()
		one, two, multi := installations()
		one.answer(one.behind("one/r"))
		two.answer(two.down(dashboard.ForgeErrorUnreachable))
		q := newHeldQueue(t, multi)

		got := q.run(t, dashboard.ForgeGitHub, "one/r", time.Minute)

		assert.Equal(t, dashboard.QueuedDone, got.Status, got.Message)
		assert.EqualValues(t, 1, one.updates.Load())
	})
}

// What kept an action waiting is forgotten by the next read that succeeds
// (#5143).
func TestAggregator_AWaitingQueuedActionRunsOnceALaterReadSucceeds(t *testing.T) {
	t.Parallel()

	// recovers queues an update while src answers failing, then lets it answer.
	recovers := func(t *testing.T, failing func(*heldSource) dashboard.Result) {
		t.Helper()
		src := &heldSource{forge: dashboard.ForgeForgejo}
		src.answer(src.upToDate("o/r"))
		q := newHeldQueue(t, src)
		q.agg.Refresh(t.Context())
		src.answer(failing(src))
		assertKeptWaiting(t, q.run(t, src.forge, "o/r", time.Minute))
		src.answer(src.behind("o/r"))

		got := q.retry(t)

		assert.Equal(t, dashboard.QueuedDone, got.Status, got.Message)
		assert.EqualValues(t, 1, src.updates.Load())
	}

	t.Run("after a held server error", func(t *testing.T) {
		t.Parallel()
		recovers(t, func(s *heldSource) dashboard.Result { return s.down(dashboard.ForgeErrorUpstream) })
	})

	t.Run("after a repository that was not read", func(t *testing.T) {
		t.Parallel()
		recovers(t, func(s *heldSource) dashboard.Result {
			return s.unread(dashboard.FailedRepo{PullRequests: true})
		})
	})

	t.Run("after a failed installation", func(t *testing.T) {
		t.Parallel()
		one := &heldSource{forge: dashboard.ForgeGitHub}
		two := &heldSource{forge: dashboard.ForgeGitHub}
		one.answer(one.upToDate("one/r"))
		two.answer(two.upToDate("two/r"))
		q := newHeldQueue(t, github.NewMulti([]github.Member{
			{ID: 1, Account: "one", Source: one},
			{ID: 2, Account: "two", Source: two},
		}))
		q.agg.Refresh(t.Context())
		two.answer(two.down(dashboard.ForgeErrorUnreachable))
		assertKeptWaiting(t, q.run(t, dashboard.ForgeGitHub, "two/r", time.Minute))
		two.answer(two.behind("two/r"))

		got := q.retry(t)

		assert.Equal(t, dashboard.QueuedDone, got.Status, got.Message)
		assert.EqualValues(t, 1, two.updates.Load())
	})

	t.Run("after a restart", func(t *testing.T) {
		t.Parallel()
		src := &heldSource{forge: dashboard.ForgeForgejo}
		src.answer(src.unread(dashboard.FailedRepo{PullRequests: true}))
		q := newHeldQueue(t, src)
		q.run(t, src.forge, "o/r", time.Minute)
		q = q.restart(src)
		assertKeptWaiting(t, q.retry(t))
		src.answer(src.behind("o/r"))

		got := q.retry(t)

		assert.Equal(t, dashboard.QueuedDone, got.Status, got.Message)
		assert.EqualValues(t, 1, src.updates.Load())
	})

	t.Run("after a webhook read the repository in between", func(t *testing.T) {
		t.Parallel()
		src := &heldSource{forge: dashboard.ForgeForgejo}
		src.answer(src.unread(dashboard.FailedRepo{PullRequests: true}))
		q := newHeldQueue(t, refreshingSource{src})
		assertKeptWaiting(t, q.run(t, src.forge, "o/r", time.Minute))
		src.answer(src.behind("o/r"))
		require.True(t, q.agg.RefreshRepo(t.Context(), src.forge, "o", "r", "o/r"))

		got := q.retry(t)

		assert.Equal(t, dashboard.QueuedDone, got.Status, got.Message)
		assert.EqualValues(t, 1, src.updates.Load())
	})
}

// gateSource answers with a good, empty read once it is let go, and says when
// it was asked.
type gateSource struct {
	forge   dashboard.Forge
	asked   chan struct{}
	release chan struct{}
}

func (s *gateSource) Forge() dashboard.Forge { return s.forge }

func (s *gateSource) Fetch(context.Context) dashboard.Result {
	close(s.asked)
	<-s.release

	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: s.forge, Reachable: true}}
}

// A pass over a spent budget keeps the old rows. When the reset comes while the
// same pass waits on another forge, those rows are still not this read's, so a
// queued action is not decided from them (#5422).
func TestAggregator_AQueuedActionIsNotDecidedFromRowsCarriedOverASpentBudget(t *testing.T) {
	t.Parallel()

	src := &heldSource{forge: dashboard.ForgeGitHub}
	gate := &gateSource{forge: dashboard.ForgeForgejo, asked: make(chan struct{}), release: make(chan struct{})}
	clock := &fakeClock{t: time.Now().UTC()}
	store := openQueueStore(t, filepath.Join(t.TempDir(), "app.db"))
	agg := dashboard.NewAggregator([]dashboard.Source{src, gate}, dashboard.WithQueuedActionBuffer(0), dashboard.WithClock(clock.now))
	agg.EnableQueuedActions(store)

	// The first read finds the budget spent for ten minutes, and #10 behind.
	first := src.behind("o/r")
	first.Health.RateLimitREST = &dashboard.RateLimit{Limit: 5000, Remaining: 0, ResetsAt: clock.now().Add(10 * time.Minute)}
	src.answer(first)
	close(gate.release)
	agg.Refresh(t.Context())

	now := clock.now()
	_, _, err := store.EnqueueQueuedAction(t.Context(), dashboard.QueuedAction{
		Action: dashboard.ActionUpdateBranch, Forge: src.forge, Repo: "o/r", Number: 10,
		Status: dashboard.QueuedWaiting, RunAt: now.Add(5 * time.Minute), CreatedAt: now,
	})
	require.NoError(t, err)

	// The action comes due while the budget is still spent. The pass carries
	// the rows over, and is still waiting on the other forge when the reset
	// passes.
	clock.advance(6 * time.Minute)
	gate.asked, gate.release = make(chan struct{}), make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		agg.ProcessQueuedActions(t.Context())
	}()
	<-gate.asked
	clock.advance(5 * time.Minute)
	close(gate.release)
	<-done

	items, err := store.QueuedActions(t.Context())
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.Equal(t, dashboard.QueuedWaiting, items[0].Status, items[0].Message)
	assert.Zero(t, src.updates.Load(), "nothing was run on rows no read returned")
}
