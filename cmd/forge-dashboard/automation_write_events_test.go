package main

import (
	"errors"
	"testing"
	"time"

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

func TestAutomationWriteEvents_ABranchStatusChangeIsRecorded(t *testing.T) {
	t.Parallel()
	seen := time.Date(2026, 12, 19, 6, 0, 0, 0, time.UTC)
	held := seen.Add(-5 * time.Second)
	change := dashboard.BranchStatusChange{
		At: seen.Add(time.Second), Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: "main",
		From: dashboard.MainBranchFailed, To: dashboard.MainBranchPassed, Source: dashboard.BranchSourcePoll,
		ObservedAt: seen, HeldObservedAt: held,
	}

	t.Run("a change says from, to, what read it and when", func(t *testing.T) {
		t.Parallel()
		sink := &captured{}

		automationWriteEvents{sink}.RecordBranchStatus(t.Context(), change)

		require.Len(t, sink.events, 1)
		e := sink.events[0]
		assert.Equal(t, serverevent.TypeBranchStatus, e.Type)
		assert.Equal(t, serverevent.SeverityInfo, e.Severity)
		assert.Equal(t, "changed", e.Code)
		assert.Equal(t, map[string]string{
			"forge": "github", "repo": "o/r", "branch": "main", "from": "failed", "to": "passed", "source": "poll",
			"observed_at": "2026-12-19T06:00:00.000Z", "held_observed_at": "2026-12-19T05:59:55.000Z",
		}, e.Attrs)
	})

	t.Run("a dropped read is a discard", func(t *testing.T) {
		t.Parallel()
		sink := &captured{}
		dropped := change
		dropped.Discarded = true

		automationWriteEvents{sink}.RecordBranchStatus(t.Context(), dropped)

		require.Len(t, sink.events, 1)
		assert.Equal(t, "discarded", sink.events[0].Code)
	})

	t.Run("a read with no known time leaves it out", func(t *testing.T) {
		t.Parallel()
		sink := &captured{}
		unknown := change
		unknown.ObservedAt, unknown.HeldObservedAt = time.Time{}, time.Time{}

		automationWriteEvents{sink}.RecordBranchStatus(t.Context(), unknown)

		require.Len(t, sink.events, 1)
		assert.NotContains(t, sink.events[0].Attrs, "observed_at")
		assert.NotContains(t, sink.events[0].Attrs, "held_observed_at")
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
