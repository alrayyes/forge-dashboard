package serverevent_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRead_KeepsTheEventsAnInitiatorCaused(t *testing.T) {
	t.Parallel()

	s := newStore(t, defaults(), nil)
	for i, attrs := range []map[string]string{
		{"initiator": "user"},
		{"initiator": "auto_merge"},
		{"initiator": "queued_action"},
		{"repo": "acme/widgets"},
		nil,
	} {
		require.NoError(t, s.Record(context.Background(), serverevent.Event{Type: serverevent.TypeForgeCall, Status: i, Attrs: attrs}))
	}

	for name, tc := range map[string]struct {
		initiators []string
		want       []int
	}{
		"no filter":          {want: []int{0, 1, 2, 3, 4}},
		"one initiator":      {initiators: []string{"user"}, want: []int{0}},
		"any of several":     {initiators: []string{"user", "queued_action"}, want: []int{0, 2}},
		"none":               {initiators: []string{"none"}, want: []int{3, 4}},
		"none with another":  {initiators: []string{"none", "auto_merge"}, want: []int{1, 3, 4}},
		"one that is absent": {initiators: []string{"merge_stack"}, want: []int{}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			page, err := s.Read(context.Background(), serverevent.Query{Initiators: tc.initiators})

			require.NoError(t, err)
			assert.Equal(t, tc.want, statuses(page.Events))
		})
	}
}
