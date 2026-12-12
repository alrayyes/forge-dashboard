package serverevent_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// five stores five events that all share one millisecond, told apart by status.
func five(t *testing.T) *serverevent.Store {
	t.Helper()

	s := newStore(t, defaults(), func() time.Time { return t0 })
	for i := range 5 {
		e := at(-time.Minute, serverevent.SeverityInfo)
		e.Status = 200 + i
		require.NoError(t, s.Record(context.Background(), e))
	}

	return s
}

func statuses(events []serverevent.Event) []int {
	out := make([]int, 0, len(events))
	for _, e := range events {
		out = append(out, e.Status)
	}

	return out
}

func TestRead_PagingBackMissesAndRepeatsNoEventOfOneMillisecond(t *testing.T) {
	t.Parallel()
	s := five(t)
	ctx := context.Background()

	var seen [][]int
	q := serverevent.Query{Limit: 2}
	for {
		page, err := s.Read(ctx, q)
		require.NoError(t, err)
		seen = append(seen, statuses(page.Events))
		if !page.More {
			break
		}
		oldest := page.Events[0].Cursor()
		q.Before = &oldest
	}

	assert.Equal(t, [][]int{{203, 204}, {201, 202}, {200}}, seen)
}

func TestRead_KeepsEverySubjectAskedFor(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), func() time.Time { return t0 })
	ctx := context.Background()
	for _, subject := range []string{"merge", "close", "image"} {
		require.NoError(t, s.Record(ctx, serverevent.Event{At: t0, Type: serverevent.TypeForgeCall, Subject: subject}))
	}

	page, err := s.Read(ctx, serverevent.Query{Type: serverevent.TypeForgeCall, Subjects: []string{"merge", "image"}})

	require.NoError(t, err)
	require.Len(t, page.Events, 2)
	assert.Equal(t, []string{"merge", "image"}, []string{page.Events[0].Subject, page.Events[1].Subject})
}
