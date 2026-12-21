package api_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func factsCold(api.CheckSubject) ([]dashboard.Check, bool) {
	return []dashboard.Check{{Name: "from facts", State: dashboard.CheckRunning}}, true
}

func TestCheckWatch_ANewSubjectIsFirstListedPartialFromFactsThenFromTheForge(t *testing.T) {
	t.Parallel()

	l := newLists(1)
	w := l.watch(t)
	w.SetCold(factsCold)

	w.Set([]api.CheckSubject{watchedMB}, false)

	first := next(t, w)
	assert.True(t, first.Partial, "the list from facts says it is still loading")
	assert.True(t, first.Final, "and is a whole listing the page can draw")
	require.Len(t, first.Checks, 1)
	assert.Equal(t, "from facts", first.Checks[0].Name)
	assert.EqualValues(t, 1, l.awaitStart(t), "the read still runs, after the partial list was sent")
	l.release(1)
	live := next(t, w)
	assert.False(t, live.Partial)
	assert.True(t, live.answered(1), "the read's list replaces it")
}

func TestCheckWatch_AListingAfterTheFirstIsNeverPartial(t *testing.T) {
	t.Parallel()

	l := newLists()
	w := l.watch(t)
	w.SetCold(factsCold)
	w.Set([]api.CheckSubject{watchedMB}, false)
	first := next(t, w)
	for !first.Final || first.Partial {
		first = next(t, w)
	}

	l.status.Store(dashboard.MainBranchFailed)
	w.OnSnapshot(l.snapshot())

	ev := next(t, w)
	assert.True(t, ev.answered(2))
	for !ev.Final {
		assert.False(t, ev.Partial, "a page already drawing the whole list is never put back on part of it")
		ev = next(t, w)
	}
	assert.False(t, ev.Partial)
}

func TestCheckWatch_ARefreshIsNeverPartial(t *testing.T) {
	t.Parallel()

	l := newLists()
	w := l.watch(t)
	// Facts are held, so only the refresh itself keeps the first listing whole.
	w.SetCold(factsCold)
	w.Set([]api.CheckSubject{watchedMB}, true)

	ev := next(t, w)

	assert.False(t, ev.Partial, "a refresh asked for a read of its own, never a start from facts")
	assert.True(t, ev.answered(1))
}

func TestCheckWatch_NoFactsMeansNoPartialListing(t *testing.T) {
	t.Parallel()

	l := newLists()
	w := l.watch(t)
	w.SetCold(func(api.CheckSubject) ([]dashboard.Check, bool) { return nil, false })

	w.Set([]api.CheckSubject{watchedMB}, false)

	assert.True(t, next(t, w).answered(1))
}
