package main

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func recordEarly(t *testing.T, e serverevent.Event, sinceStart time.Duration) serverevent.Event {
	t.Helper()

	started := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	inner := &systemSink{}
	sink := newEarlySink(inner, started, 2*time.Minute, func() time.Time { return started.Add(sinceStart) })

	require.NoError(t, sink.Record(t.Context(), e))
	require.Len(t, inner.got, 1)

	return inner.got[0]
}

func TestEarlySink_TagsAnEventRecordedSoonAfterTheStart(t *testing.T) {
	t.Parallel()

	got := recordEarly(t, serverevent.Event{Type: serverevent.TypeRequest}, 30*time.Second)

	assert.Equal(t, "true", got.Attrs["after_start"])
}

func TestEarlySink_LeavesALaterEventAlone(t *testing.T) {
	t.Parallel()

	got := recordEarly(t, serverevent.Event{Type: serverevent.TypeRequest}, 3*time.Minute)

	assert.NotContains(t, got.Attrs, "after_start")
}

func TestEarlySink_UsesTheTimeTheEventCarries(t *testing.T) {
	t.Parallel()

	at := time.Date(2026, 12, 17, 12, 0, 10, 0, time.UTC)
	got := recordEarly(t, serverevent.Event{Type: serverevent.TypeRequest, At: at}, 10*time.Minute)

	assert.Equal(t, "true", got.Attrs["after_start"])
}

func TestEarlySink_KeepsTheAttrsTheEventHad(t *testing.T) {
	t.Parallel()

	got := recordEarly(t, serverevent.Event{Type: serverevent.TypeForgeCall, Attrs: map[string]string{"forge": "github"}}, time.Second)

	assert.Equal(t, "github", got.Attrs["forge"])
}

func TestEarlySink_DoesNotTagTheSystemEventsThemselves(t *testing.T) {
	t.Parallel()

	got := recordEarly(t, serverevent.Event{Type: serverevent.TypeSystem, Code: "starting"}, time.Second)

	assert.NotContains(t, got.Attrs, "after_start")
}

func TestEarlySink_DoesNotChangeTheMapTheCallerPassed(t *testing.T) {
	t.Parallel()

	attrs := map[string]string{"forge": "github"}
	recordEarly(t, serverevent.Event{Type: serverevent.TypeForgeCall, Attrs: attrs}, time.Second)

	assert.NotContains(t, attrs, "after_start")
}

func slowListing(outcome string) serverevent.Event {
	return serverevent.Event{
		Type: serverevent.TypeForgeCall, Severity: serverevent.SeverityWarn, Subject: "list_checks", Code: "slow",
		Attrs: map[string]string{"outcome": outcome},
	}
}

func TestEarlySink_ASlowListingSoonAfterTheStartIsInfo(t *testing.T) {
	t.Parallel()

	got := recordEarly(t, slowListing("listed"), 30*time.Second)

	assert.Equal(t, serverevent.SeverityInfo, got.Severity)
}

func TestEarlySink_AFailedSlowListingAfterTheStartStaysAWarning(t *testing.T) {
	t.Parallel()

	got := recordEarly(t, slowListing("failed"), 30*time.Second)

	assert.Equal(t, serverevent.SeverityWarn, got.Severity)
}

func TestEarlySink_ALaterSlowListingStaysAWarning(t *testing.T) {
	t.Parallel()

	got := recordEarly(t, slowListing("listed"), 3*time.Minute)

	assert.Equal(t, serverevent.SeverityWarn, got.Severity)
}
