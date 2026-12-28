package dashboard_test

import (
	"context"
	"errors"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// timelineSource is a forge that can say from a pull request's timeline why it
// left its merge queue (#8765).
type timelineSource struct {
	listingSource

	exit    dashboard.QueueExit
	found   bool
	err     error
	lookups int
}

func (s *timelineSource) ReadQueueExit(_ context.Context, _, _ string, number int) (dashboard.QueueExit, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lookups++
	exit := s.exit
	exit.Number = number

	return exit, s.found, s.err
}

func (s *timelineSource) FetchRepo(ctx context.Context, _, _, _ string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	return s.Fetch(ctx).PullRequests, nil, nil
}

type timelineBoard struct {
	queueBoard

	timeline *timelineSource
}

// newTimelineBoard is newQueueBoard on a forge with a timeline, whose removal
// event gives reason.
func newTimelineBoard(t *testing.T, reason dashboard.MergeQueueReason, opts ...dashboard.AggregatorOption) timelineBoard {
	t.Helper()

	src := &timelineSource{exit: dashboard.QueueExit{Reason: reason, By: "github-merge-queue"}, found: true}
	q := timelineBoard{t: t, src: &src.listingSource, timeline: src, agg: dashboard.NewAggregator([]dashboard.Source{src}, opts...)}
	q.read("aaa", queuedPlace())

	return q
}

func (q timelineBoard) lookups() int {
	q.timeline.mu.Lock()
	defer q.timeline.mu.Unlock()

	return q.timeline.lookups
}

func (q timelineBoard) answer(found bool, err error) {
	q.timeline.mu.Lock()
	defer q.timeline.mu.Unlock()
	q.timeline.found, q.timeline.err = found, err
}

func TestQueueRecover_AMissedDeliveryIsReadFromTheTimeline(t *testing.T) {
	t.Parallel()

	q := newTimelineBoard(t, dashboard.MergeQueueChecksFailed)

	q.read("aaa", nil)
	assert.Equal(t, droppedFor(dashboard.MergeQueueChecksFailed), q.place())

	q.read("aaa", nil)
	assert.Equal(t, droppedFor(dashboard.MergeQueueChecksFailed), q.place(), "a later read keeps it")
	assert.Equal(t, 1, q.lookups(), "the timeline is read once")
}

func TestQueueRecover_AScopedReadRecoversItToo(t *testing.T) {
	t.Parallel()

	q := newTimelineBoard(t, dashboard.MergeQueueConflict)
	q.src.mu.Lock()
	q.src.prs[0].MergeQueuePlace = nil
	q.src.mu.Unlock()

	q.agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "r", "o/r")

	assert.Equal(t, droppedFor(dashboard.MergeQueueConflict), q.place())
}

func TestQueueRecover_RemovedByTheViewerIsBackToNormal(t *testing.T) {
	t.Parallel()

	q := newTimelineBoard(t, dashboard.MergeQueueRemoved, dashboard.WithOwnLogins(func(context.Context, dashboard.Forge) string { return "GitHub-Merge-Queue" }))

	q.read("aaa", nil)
	q.read("aaa", nil)

	assert.Nil(t, q.place())
	assert.Equal(t, 1, q.lookups())
}

func TestQueueRecover_NoRemovalOnTheTimelineSaysNothing(t *testing.T) {
	t.Parallel()

	q := newTimelineBoard(t, dashboard.MergeQueueNoReason)
	q.answer(false, nil)

	q.read("aaa", nil)
	q.read("aaa", nil)

	assert.Nil(t, q.place())
	assert.Equal(t, 1, q.lookups())
}

func TestQueueRecover_AFailedLookupIsTriedAgainOnTheNextRead(t *testing.T) {
	t.Parallel()

	q := newTimelineBoard(t, dashboard.MergeQueueTimedOut)
	q.answer(false, errors.New("boom"))
	q.read("aaa", nil)
	assert.Nil(t, q.place())

	q.answer(true, nil)
	q.read("aaa", nil)

	assert.Equal(t, droppedFor(dashboard.MergeQueueTimedOut), q.place())
}

// A forge that refuses the read (no permission, not found) refuses it every
// time: the row is not asked about for ever.
func TestQueueRecover_ALookupThatAlwaysFailsStopsBeingAsked(t *testing.T) {
	t.Parallel()

	q := newTimelineBoard(t, dashboard.MergeQueueNoReason)
	q.answer(false, errors.New("FORBIDDEN"))

	for range 10 {
		q.read("aaa", nil)
	}

	assert.Equal(t, 3, q.lookups())
	assert.Nil(t, q.place())
}

func TestQueueRecover_ADeliveryThatArrivedNeedsNoLookup(t *testing.T) {
	t.Parallel()

	q := newTimelineBoard(t, dashboard.MergeQueueOtherReason)
	q.leaves(dashboard.QueueExit{Number: 1, Head: "aaa", Reason: dashboard.MergeQueueCleared})

	q.read("aaa", nil)

	assert.Equal(t, droppedFor(dashboard.MergeQueueCleared), q.place())
	assert.Zero(t, q.lookups())
}

func TestQueueRecover_NoLookupWithoutAQueuedRow(t *testing.T) {
	t.Parallel()

	src := &timelineSource{found: true}
	q := timelineBoard{t: t, src: &src.listingSource, timeline: src, agg: dashboard.NewAggregator([]dashboard.Source{src})}

	q.read("aaa", nil)
	q.read("aaa", nil)

	assert.Zero(t, q.lookups())
}

func TestQueueRecover_ANewCommitNeedsNoLookup(t *testing.T) {
	t.Parallel()

	q := newTimelineBoard(t, dashboard.MergeQueueOtherReason)

	q.read("bbb", nil)

	assert.Nil(t, q.place())
	assert.Zero(t, q.lookups())
}
