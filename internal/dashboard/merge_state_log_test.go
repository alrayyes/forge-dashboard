package dashboard_test

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type mergeLogHarness struct {
	buf *bytes.Buffer
	now time.Time
	log *dashboard.MergeStateLog
}

func newMergeLogHarness() *mergeLogHarness {
	h := &mergeLogHarness{buf: &bytes.Buffer{}, now: time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)}
	logger := slog.New(slog.NewJSONHandler(h.buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	h.log = dashboard.NewMergeStateLog(logger, func() time.Time { return h.now })

	return h
}

func (h *mergeLogHarness) lines(t *testing.T) []map[string]any {
	t.Helper()

	var out []map[string]any
	for raw := range strings.SplitSeq(strings.TrimSpace(h.buf.String()), "\n") {
		if raw == "" {
			continue
		}
		var m map[string]any
		require.NoError(t, json.Unmarshal([]byte(raw), &m))
		out = append(out, m)
	}

	return out
}

func unknownPR(raw dashboard.MergeRaw) dashboard.PullRequest {
	return dashboard.PullRequest{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 7, HeadSHA: "abc123",
		MergeStatus: dashboard.MergeUnknown, CI: dashboard.CISuccess, MergeRaw: raw,
	}
}

func TestMergeStateLog_UnknownStatus_LogsOneLineWithTheRawFacts(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()

	h.log.Observe([]dashboard.PullRequest{unknownPR(dashboard.MergeRaw{Mergeability: "UNKNOWN", MergeState: "UNKNOWN"})})

	lines := h.lines(t)
	require.Len(t, lines, 1)
	line := lines[0]
	assert.Equal(t, "DEBUG", line["level"])
	assert.Equal(t, "merge status held", line["msg"])
	assert.Equal(t, "github", line["forge"])
	assert.Equal(t, "o/r", line["repo"])
	assert.EqualValues(t, 7, line["number"])
	assert.Equal(t, "abc123", line["head_sha"])
	assert.Equal(t, "UNKNOWN", line["mergeability"])
	assert.Equal(t, "UNKNOWN", line["merge_state"])
	assert.Equal(t, "unknown", line["state"])
	assert.Equal(t, "entered", line["event"])
}

func TestMergeStateLog_SameValueOnTheNextRead_LogsNothingMore(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()
	pr := unknownPR(dashboard.MergeRaw{MergeState: "UNKNOWN"})

	h.log.Observe([]dashboard.PullRequest{pr})
	h.now = h.now.Add(30 * time.Second)
	h.log.Observe([]dashboard.PullRequest{pr})

	assert.Len(t, h.lines(t), 1)
}

func TestMergeStateLog_RawValueChanges_LogsAgain(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()

	h.log.Observe([]dashboard.PullRequest{unknownPR(dashboard.MergeRaw{MergeState: "UNKNOWN"})})
	h.log.Observe([]dashboard.PullRequest{unknownPR(dashboard.MergeRaw{MergeState: "DRAFT"})})

	lines := h.lines(t)
	require.Len(t, lines, 2)
	assert.Equal(t, "changed", lines[1]["event"])
	assert.Equal(t, "DRAFT", lines[1]["merge_state"])
}

func TestMergeStateLog_CrossesTwoMinutes_LogsOnceMore(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()
	pr := unknownPR(dashboard.MergeRaw{MergeState: "UNKNOWN"})

	h.log.Observe([]dashboard.PullRequest{pr})
	h.now = h.now.Add(2*time.Minute + time.Second)
	h.log.Observe([]dashboard.PullRequest{pr})
	h.now = h.now.Add(time.Minute)
	h.log.Observe([]dashboard.PullRequest{pr})

	lines := h.lines(t)
	require.Len(t, lines, 2)
	assert.Equal(t, "still_waiting", lines[1]["event"])
	assert.EqualValues(t, 121, lines[1]["held_for_seconds"])
}

func TestMergeStateLog_StatusSettles_LogsExitWithTheDuration(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()
	pr := unknownPR(dashboard.MergeRaw{MergeState: "UNKNOWN"})

	h.log.Observe([]dashboard.PullRequest{pr})
	h.now = h.now.Add(45 * time.Second)
	pr.MergeStatus = dashboard.MergeMergeable
	h.log.Observe([]dashboard.PullRequest{pr})

	lines := h.lines(t)
	require.Len(t, lines, 2)
	assert.Equal(t, "exited", lines[1]["event"])
	assert.EqualValues(t, 45, lines[1]["held_for_seconds"])
}

func TestMergeStateLog_CheckingAndWaitingForCI_LogTheSameShape(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()
	checking := unknownPR(dashboard.MergeRaw{Mergeability: "false"})
	checking.MergeStatus = dashboard.MergeChecking
	ci := unknownPR(dashboard.MergeRaw{MergeState: "BLOCKED"})
	ci.Number, ci.MergeStatus, ci.CI = 8, dashboard.MergeBlocked, dashboard.CIPending

	h.log.Observe([]dashboard.PullRequest{checking, ci})

	lines := h.lines(t)
	require.Len(t, lines, 2)
	assert.Equal(t, "checking", lines[0]["state"])
	assert.Equal(t, "waiting_for_ci", lines[1]["state"])
	assert.Equal(t, "merge status held", lines[1]["msg"])
}

func TestMergeStateLog_Facts_ReportTheHeldState(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()
	h.log.Observe([]dashboard.PullRequest{unknownPR(dashboard.MergeRaw{Mergeability: "m", MergeState: "UNKNOWN"})})
	h.now = h.now.Add(10 * time.Second)

	facts, ok := h.log.Facts(dashboard.ForgeGitHub, "o/r", 7)

	require.True(t, ok)
	assert.Equal(t, "unknown", facts.State)
	assert.Equal(t, "UNKNOWN", facts.MergeState)
	assert.Equal(t, "m", facts.Mergeability)
	assert.Equal(t, "abc123", facts.HeadSHA)
	assert.EqualValues(t, 10, facts.HeldForSeconds)
}

func TestMergeStateLog_Facts_NothingHeld_IsNotFound(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()

	_, ok := h.log.Facts(dashboard.ForgeGitHub, "o/r", 7)

	assert.False(t, ok)
}

func TestMergeStateLog_APullRequestLeavesTheSnapshot_LogsAnExit(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()

	h.log.Observe([]dashboard.PullRequest{unknownPR(dashboard.MergeRaw{MergeState: "UNKNOWN"})})
	h.now = h.now.Add(20 * time.Second)
	h.log.Observe(nil)

	lines := h.lines(t)
	require.Len(t, lines, 2)
	assert.Equal(t, "exited", lines[1]["event"])
}

func TestMergeStateLog_UnknownBecomesChecking_LogsAnExitThenAnEntry(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()
	pr := unknownPR(dashboard.MergeRaw{MergeState: "UNKNOWN"})

	h.log.Observe([]dashboard.PullRequest{pr})
	pr.MergeStatus = dashboard.MergeChecking
	h.log.Observe([]dashboard.PullRequest{pr})

	lines := h.lines(t)
	require.Len(t, lines, 3)
	t.Run("the old state exits", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "exited", lines[1]["event"])
		assert.Equal(t, "unknown", lines[1]["state"])
	})
	t.Run("the new state enters", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "entered", lines[2]["event"])
		assert.Equal(t, "checking", lines[2]["state"])
	})
}

func TestMergeStateLog_AnOlderSnapshotArrivingLate_IsIgnored(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()
	older := h.now
	newer := h.now.Add(time.Second)
	waiting := unknownPR(dashboard.MergeRaw{MergeState: "UNKNOWN"})
	settled := waiting
	settled.MergeStatus = dashboard.MergeMergeable

	h.log.ObserveAt(newer, []dashboard.PullRequest{settled})
	h.log.ObserveAt(older, []dashboard.PullRequest{waiting})

	assert.Empty(t, h.lines(t), "a snapshot older than the last one seen would log an enter for a state that already ended")
}

func TestMergeStateLog_Facts_CountFromTheFirstSightingNotFromTheForge(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()
	h.log.Observe([]dashboard.PullRequest{unknownPR(dashboard.MergeRaw{MergeState: "UNKNOWN"})})
	h.now = h.now.Add(90 * time.Second)

	facts, ok := h.log.Facts(dashboard.ForgeGitHub, "o/r", 7)

	require.True(t, ok)
	assert.EqualValues(t, 90, facts.HeldForSeconds, "the count starts when this process first saw the state")
}

func TestMergeStateLog_ASnapshotWithTheSameStamp_IsObserved(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()
	at := h.now
	waiting := unknownPR(dashboard.MergeRaw{MergeState: "UNKNOWN"})
	settled := waiting
	settled.MergeStatus = dashboard.MergeMergeable

	h.log.ObserveAt(at, []dashboard.PullRequest{waiting})
	h.log.ObserveAt(at, []dashboard.PullRequest{settled})

	assert.Len(t, h.lines(t), 2, "stamps can repeat, so an equal one is not late")
}

func TestMergeStateLog_ASnapshotWithNoStamp_IsNeverSkipped(t *testing.T) {
	t.Parallel()
	h := newMergeLogHarness()
	waiting := unknownPR(dashboard.MergeRaw{MergeState: "UNKNOWN"})

	h.log.ObserveAt(h.now.Add(time.Hour), nil)
	h.log.ObserveAt(time.Time{}, []dashboard.PullRequest{waiting})

	assert.Len(t, h.lines(t), 1)
}
