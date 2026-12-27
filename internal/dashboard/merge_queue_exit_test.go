package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// queueBoard is a board with pull request 1 of o/r on it, waiting third in the
// merge queue at head aaa.
type queueBoard struct {
	t   *testing.T
	src *listingSource
	agg *dashboard.Aggregator
}

func queuedPlace() *dashboard.MergeQueuePlace {
	return &dashboard.MergeQueuePlace{State: dashboard.MergeQueueQueued, Position: 3}
}

func newQueueBoard(t *testing.T) queueBoard {
	t.Helper()

	q := queueBoard{t: t, src: &listingSource{}}
	q.agg = dashboard.NewAggregator([]dashboard.Source{q.src})
	q.read("aaa", queuedPlace())

	return q
}

// read has the forge answer pull request 1 with this head and place, and the
// board read it.
func (q queueBoard) read(head string, place *dashboard.MergeQueuePlace) {
	q.src.mu.Lock()
	q.src.prs = []dashboard.PullRequest{{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1, HeadSHA: head,
		MergeQueue: true, MergeQueuePlace: place,
	}}
	q.src.mu.Unlock()
	q.agg.Refresh(q.t.Context())
}

func (q queueBoard) leaves(exit dashboard.QueueExit) {
	q.agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", QueueExit: &exit,
		Facts: []dashboard.Fact{{Kind: dashboard.FactPullRequestChanged, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}},
	})
}

func (q queueBoard) place() *dashboard.MergeQueuePlace {
	snap := q.agg.Get()
	require.Len(q.t, snap.PullRequests, 1)

	return snap.PullRequests[0].MergeQueuePlace
}

func droppedFor(reason dashboard.MergeQueueReason) *dashboard.MergeQueuePlace {
	return &dashboard.MergeQueuePlace{State: dashboard.MergeQueueDropped, Reason: reason}
}

func checksFailed(head string) dashboard.QueueExit {
	return dashboard.QueueExit{Number: 1, Head: head, Reason: dashboard.MergeQueueChecksFailed}
}

func TestQueueExit_TheRowSaysWhyAtOnce(t *testing.T) {
	t.Parallel()

	q := newQueueBoard(t)
	ch, unsubscribe := q.agg.Subscribe()
	defer unsubscribe()

	q.leaves(checksFailed("aaa"))

	assert.Equal(t, droppedFor(dashboard.MergeQueueChecksFailed), (<-ch).PullRequests[0].MergeQueuePlace)
}

func TestQueueExit_LaterReadsOfTheSameCommitKeepIt(t *testing.T) {
	t.Parallel()

	q := newQueueBoard(t)
	q.leaves(checksFailed("aaa"))

	q.read("aaa", nil)
	q.read("aaa", nil)

	assert.Equal(t, droppedFor(dashboard.MergeQueueChecksFailed), q.place())
}

func TestQueueExit_ArrivingAfterTheRowWasReadAgain(t *testing.T) {
	t.Parallel()

	q := newQueueBoard(t)
	q.read("aaa", nil)

	q.leaves(checksFailed("aaa"))

	assert.Equal(t, droppedFor(dashboard.MergeQueueChecksFailed), q.place())
}

func TestQueueExit_ANewCommitClearsIt(t *testing.T) {
	t.Parallel()

	q := newQueueBoard(t)
	q.leaves(checksFailed("aaa"))

	q.read("bbb", nil)

	assert.Nil(t, q.place())
}

func TestQueueExit_AfterTheNewCommitWasReadChangesNothing(t *testing.T) {
	t.Parallel()

	// A push takes the pull request out of the queue, and the delivery can name
	// either head.
	for _, head := range []string{"aaa", "bbb"} {
		t.Run(head, func(t *testing.T) {
			t.Parallel()

			q := newQueueBoard(t)
			q.read("bbb", nil)

			q.leaves(checksFailed(head))

			assert.Nil(t, q.place())
			q.read("bbb", nil)
			assert.Nil(t, q.place())
		})
	}
}

func TestQueueExit_QueuedAgainClearsIt(t *testing.T) {
	t.Parallel()

	q := newQueueBoard(t)
	q.leaves(checksFailed("aaa"))

	q.read("aaa", queuedPlace())
	assert.Equal(t, queuedPlace(), q.place())

	q.read("aaa", nil)
	assert.Nil(t, q.place())
}

func TestQueueExit_RemovedByTheViewerIsBackToNormal(t *testing.T) {
	t.Parallel()

	q := newQueueBoard(t)

	q.leaves(dashboard.QueueExit{Number: 1, Head: "aaa", Reason: dashboard.MergeQueueRemoved, Quiet: true})

	assert.Nil(t, q.place())
	q.read("aaa", nil)
	assert.Nil(t, q.place())
}
