package main

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type systemSink struct{ got []serverevent.Event }

func (s *systemSink) Record(_ context.Context, e serverevent.Event) error {
	s.got = append(s.got, e)

	return nil
}

func TestServeRecorded_RecordsTheStartAndTheStop(t *testing.T) {
	t.Parallel()

	sink := &systemSink{}
	started := time.Now().Add(-time.Minute)

	err := serveRecorded(t.Context(), sink, "1.2.3", started, func(context.Context) error {
		require.Len(t, sink.got, 1, "the start is on record while the server runs")

		return nil
	})

	require.NoError(t, err)
	require.Len(t, sink.got, 2)
	for _, e := range sink.got {
		assert.Equal(t, serverevent.TypeSystem, e.Type)
		assert.Equal(t, "server", e.Subject)
		assert.Equal(t, serverevent.SeverityInfo, e.Severity)
		assert.Equal(t, map[string]string{"version": "1.2.3"}, e.Attrs)
	}
	assert.Equal(t, "starting", sink.got[0].Code)
	assert.Equal(t, "stopped", sink.got[1].Code)
	assert.GreaterOrEqual(t, sink.got[1].DurationMS, time.Minute.Milliseconds(), "how long it was up")
}

func TestServeRecorded_AServerThatFailsIsAnErrorWithoutItsText(t *testing.T) {
	t.Parallel()

	sink := &systemSink{}
	failure := errors.New("listen tcp 10.0.0.1:8080: in use")
	// The signal has arrived by the time the stop is recorded.
	ctx, cancel := context.WithCancel(t.Context())

	err := serveRecorded(ctx, sink, "dev", time.Now(), func(context.Context) error {
		cancel()

		return failure
	})

	require.ErrorIs(t, err, failure)
	require.Len(t, sink.got, 2)
	assert.Equal(t, "failed", sink.got[1].Code)
	assert.Equal(t, serverevent.SeverityError, sink.got[1].Severity)
	assert.NotContains(t, sink.got[1].Attrs, "error")
}

func TestRecordDraining_IsASystemEventNamedDraining(t *testing.T) {
	t.Parallel()

	sink := &systemSink{}

	recordDraining(t.Context(), sink, "1.2.3")

	require.Len(t, sink.got, 1)
	assert.Equal(t, serverevent.TypeSystem, sink.got[0].Type)
	assert.Equal(t, "draining", sink.got[0].Code)
	assert.Equal(t, serverevent.SeverityInfo, sink.got[0].Severity)
}
