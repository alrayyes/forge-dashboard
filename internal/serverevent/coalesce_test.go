package serverevent_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type keptEvents struct{ got []serverevent.Event }

func (k *keptEvents) Record(_ context.Context, e serverevent.Event) error {
	k.got = append(k.got, e)

	return nil
}

func TestCoalescer_KeepsOneEventPerKeyAWindowAndCountsTheRest(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	kept := &keptEvents{}
	c := serverevent.NewCoalescer(kept, time.Minute, func() time.Time { return now })
	e := serverevent.Event{Type: serverevent.TypeAuth, Subject: "sign_in"}

	for range 3 {
		require.NoError(t, c.Record(t.Context(), "a", e))
	}
	require.NoError(t, c.Record(t.Context(), "b", e))
	require.Len(t, kept.got, 2, "one for each key")
	assert.Empty(t, kept.got[0].Attrs["suppressed"])

	now = now.Add(time.Minute)
	require.NoError(t, c.Record(t.Context(), "a", e))

	require.Len(t, kept.got, 3)
	assert.Equal(t, "2", kept.got[2].Attrs["suppressed"])
}

func TestCoalescer_LeavesTheCallersAttributesAlone(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	kept := &keptEvents{}
	c := serverevent.NewCoalescer(kept, time.Minute, func() time.Time { return now })
	attrs := map[string]string{"provider": "github"}
	e := serverevent.Event{Type: serverevent.TypeAuth, Attrs: attrs}

	require.NoError(t, c.Record(t.Context(), "a", e))
	require.NoError(t, c.Record(t.Context(), "a", e))
	now = now.Add(time.Minute)
	require.NoError(t, c.Record(t.Context(), "a", e))

	assert.Equal(t, map[string]string{"provider": "github"}, attrs)
}
