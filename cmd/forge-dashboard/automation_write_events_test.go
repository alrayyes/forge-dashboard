package main

import (
	"errors"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func recordedWrite(t *testing.T, w dashboard.AutomationWrite) serverevent.Event {
	t.Helper()
	c := &captured{}

	automationWriteEvents{c}.RecordAutomationWrite(t.Context(), w)

	require.Len(t, c.events, 1)

	return c.events[0]
}

func TestAutomationWriteEvents(t *testing.T) {
	t.Parallel()
	write := dashboard.AutomationWrite{By: dashboard.AutomationMergeStack, Operation: "merge", Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 3}

	t.Run("is a forge call about the operation", func(t *testing.T) {
		t.Parallel()
		e := recordedWrite(t, write)

		assert.Equal(t, serverevent.TypeForgeCall, e.Type)
		assert.Equal(t, "merge", e.Subject)
		assert.Equal(t, "done", e.Code)
		assert.Equal(t, serverevent.SeverityInfo, e.Severity)
	})

	t.Run("says what did it and to what", func(t *testing.T) {
		t.Parallel()
		e := recordedWrite(t, write)

		assert.Equal(t, map[string]string{"forge": "github", "repo": "o/r", "number": "3", "initiator": "merge_stack"}, e.Attrs)
	})

	t.Run("a failure warns and keeps none of the forge's text", func(t *testing.T) {
		t.Parallel()
		failed := write
		failed.Err = errors.New("token abc at https://forge.example")

		e := recordedWrite(t, failed)

		assert.Equal(t, "failed", e.Code)
		assert.Equal(t, serverevent.SeverityWarn, e.Severity)
		assert.NotContains(t, e.Attrs, "error")
	})
}

func TestAutomationWriteEvents_ADecisionIsRecordedToo(t *testing.T) {
	t.Parallel()
	sink := &captured{}
	d := dashboard.AutomationDecision{
		By: dashboard.AutomationQueuedAction, Outcome: dashboard.DecisionSkipped, Reason: "not_open",
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 5, Action: dashboard.ActionUpdateBranch,
	}

	automationWriteEvents{sink}.RecordAutomationDecision(t.Context(), d)

	assert.Equal(t, []serverevent.Event{api.AutomationDecisionEvent(d)}, sink.events)
}
