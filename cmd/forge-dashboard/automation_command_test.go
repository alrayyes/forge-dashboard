package main

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
)

type oneEvent struct{ e serverevent.Event }

func (s *oneEvent) Record(_ context.Context, e serverevent.Event) error {
	s.e = e

	return nil
}

func TestAutomationWriteEvents_ABotCommandIsNamed(t *testing.T) {
	t.Parallel()
	sink := &oneEvent{}

	automationWriteEvents{sink: sink}.RecordAutomationWrite(t.Context(), dashboard.AutomationWrite{Operation: "dependabot", Command: "recreate"})

	assert.Equal(t, "recreate", sink.e.Attrs["command"])
}
