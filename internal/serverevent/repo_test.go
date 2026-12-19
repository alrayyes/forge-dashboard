package serverevent_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// about stores events that name repositories and pull requests, told apart by
// status.
func about(t *testing.T) *serverevent.Store {
	t.Helper()
	s := newStore(t, defaults(), nil)
	for i, attrs := range []map[string]string{
		{"repo": "acme/widgets", "number": "7"},
		{"repo": "Acme/Widgets", "number": "8"},
		{"repo": "acme/widgets"},
		{"repo": "acme/widgets-old", "number": "7"},
		{"repo": "other/widgets", "number": "7"},
		nil,
		{"forge": "github"},
	} {
		require.NoError(t, s.Record(context.Background(), serverevent.Event{Type: serverevent.TypeRequest, Status: i, Attrs: attrs}))
	}

	return s
}

func TestRead_KeepsTheEventsNamingARepository(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		repo   string
		number int
		want   []int
	}{
		"no repository":                  {want: []int{0, 1, 2, 3, 4, 5, 6}},
		"the whole name, in any case":    {repo: "ACME/widgets", want: []int{0, 1, 2}},
		"never part of a name":           {repo: "acme/widget", want: []int{}},
		"a wildcard is only a character": {repo: "acme/%", want: []int{}},
		"one pull request of it":         {repo: "acme/widgets", number: 7, want: []int{0}},
		"a number naming none":           {repo: "acme/widgets", number: 70, want: []int{}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			page, err := about(t).Read(context.Background(), serverevent.Query{Repo: tc.repo, Number: tc.number})

			require.NoError(t, err)
			assert.Equal(t, tc.want, statuses(page.Events))
		})
	}
}

func TestRead_PagesBackThroughARepositorysEvents(t *testing.T) {
	t.Parallel()
	s := about(t)

	newest, err := s.Read(context.Background(), serverevent.Query{Repo: "acme/widgets", Limit: 2})
	require.NoError(t, err)
	require.True(t, newest.More)
	before := newest.Events[0].Cursor()
	older, err := s.Read(context.Background(), serverevent.Query{Repo: "acme/widgets", Limit: 2, Before: &before})
	require.NoError(t, err)

	assert.Equal(t, [][]int{{1, 2}, {0}}, [][]int{statuses(newest.Events), statuses(older.Events)})
	assert.False(t, older.More)
}

func TestRead_KeepsTheEventsNamingABranch(t *testing.T) {
	t.Parallel()
	s := newStore(t, defaults(), nil)
	for i, attrs := range []map[string]string{
		{"repo": "acme/widgets", "branch": "main"},
		{"repo": "acme/widgets", "branch": "release"},
		{"repo": "acme/widgets"},
		{"repo": "other/widgets", "branch": "main"},
	} {
		require.NoError(t, s.Record(context.Background(), serverevent.Event{Type: serverevent.TypeSystem, Status: i, Attrs: attrs}))
	}

	page, err := s.Read(context.Background(), serverevent.Query{Repo: "acme/widgets", Branch: "main"})

	require.NoError(t, err)
	assert.Equal(t, []int{0}, statuses(page.Events))
}
