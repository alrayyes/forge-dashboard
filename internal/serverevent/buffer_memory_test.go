package serverevent_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

func TestBuffer_MemoryOwnersCountsTheEventsStillWaiting(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(t.Context())
	inner := &sink{release: make(chan struct{})}
	buf := serverevent.NewBuffer(ctx, inner, 8)
	t.Cleanup(func() { cancel(); close(inner.release); <-buf.Done() })

	// The drain takes the first event and blocks in the sink; the rest wait.
	for range 4 {
		require.NoError(t, buf.Record(ctx, event("x")))
	}

	require.Eventually(t, func() bool { return len(buf.MemoryOwners()) == 1 && buf.MemoryOwners()[0].Entries == 3 }, 2*time.Second, time.Millisecond)

	got := buf.MemoryOwners()[0]
	assert.Equal(t, "event_buffer", got.Name)
	assert.Positive(t, got.Bytes)
	assert.True(t, got.Approximate)
}
