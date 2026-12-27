package main

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type accessSpy struct{ got chan string }

func (s accessSpy) AccessChanged(_ context.Context, c dashboard.AccessChange) { s.got <- c.ID }

func newAccessChange(id string) dashboard.AccessChange {
	return dashboard.AccessChange{
		ID: id, Forge: dashboard.ForgeGitHub, Repo: "demo-lab/portal",
		Kind: dashboard.AccessDeployKey, At: time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC),
	}
}

func TestAccessNotify_ARecordedChangeIsToldOnce(t *testing.T) {
	t.Parallel()
	store := newScheduledStore(t)
	spy := accessSpy{got: make(chan string, 4)}
	watch := newAccessNotify(spy)
	store.OnAccessChange(watch.Observe)
	go watch.Run(t.Context())

	require.NoError(t, store.RecordAccessChange(t.Context(), newAccessChange("one")))
	require.NoError(t, store.RecordAccessChange(t.Context(), newAccessChange("one")))
	require.NoError(t, store.RecordAccessChange(t.Context(), newAccessChange("two")))

	assert.Equal(t, "one", <-spy.got)
	assert.Equal(t, "two", <-spy.got)
}

// Observe is called from a delivery's request and from a refresh, so it never
// waits, however far behind the sender is.
func TestAccessNotify_ObserveNeverBlocks(t *testing.T) {
	t.Parallel()
	watch := newAccessNotify(accessSpy{})

	for range accessNotifyBacklog + 5 {
		watch.Observe(newAccessChange("one"))
	}
}
