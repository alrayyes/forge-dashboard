package github_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestLastHandRun(t *testing.T) {
	t.Parallel()

	at := time.Date(2026, 12, 1, 3, 0, 0, 0, time.UTC)
	client := handRunServer(t, map[string]any{
		"id": 9, "status": "completed", "conclusion": "success", "head_sha": "abc", "html_url": "https://github.com/alrayyes/a/actions/runs/9",
		"created_at": "2026-12-01T03:00:00Z", "run_started_at": "2026-12-01T03:00:00Z", "updated_at": "2026-12-01T03:05:00Z",
	})

	got, err := client.LastHandRun(t.Context(), "alrayyes", "a", "nightly.yml", "main", at.Add(-time.Hour))

	require.NoError(t, err)
	assert.Equal(t, &dashboard.ScheduleRun{ID: 9, Status: dashboard.ScheduleRunSuccess, URL: "https://github.com/alrayyes/a/actions/runs/9", Commit: "abc", Branch: "main", CreatedAt: at, StartedAt: at, FinishedAt: at.Add(5 * time.Minute)}, got)
}

func TestLastHandRunThatNeverWas(t *testing.T) {
	t.Parallel()

	got, err := handRunServer(t).LastHandRun(t.Context(), "alrayyes", "a", "nightly.yml", "main", time.Time{})

	require.NoError(t, err)
	assert.Nil(t, got)
}
