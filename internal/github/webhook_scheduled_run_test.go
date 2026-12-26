package github_test

import (
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

const scheduledSHA = "5555555555555555555555555555555555555555"

func scheduledBody(action, conclusion, event string) string {
	return `{"action":"` + action + `","workflow_run":{"id":41,"event":"` + event + `","path":".github/workflows/nightly.yml",` +
		`"head_sha":"` + scheduledSHA + `","status":"completed","conclusion":"` + conclusion + `",` +
		`"html_url":"https://github.com/o/r/actions/runs/41","updated_at":"2026-12-26T02:00:00Z"},` +
		`"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`
}

func TestReadDelivery_AScheduledWorkflowRunIsRead(t *testing.T) {
	t.Parallel()

	want := dashboard.ScheduledRun{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Workflow: "nightly.yml", RunID: 41,
		URL: "https://github.com/o/r/actions/runs/41", Commit: scheduledSHA,
		FinishedAt: time.Date(2026, 12, 26, 2, 0, 0, 0, time.UTC),
	}
	for conclusion, failed := range map[string]bool{"failure": true, "timed_out": true, "startup_failure": true, "success": false} {
		want.Failed = failed
		got := delivery("workflow_run", scheduledBody("completed", conclusion, "schedule"))

		assert.Equal(t, &want, got.Scheduled, conclusion)
	}
}

func TestReadDelivery_WhatSaysNothingOfAScheduleIsNotAScheduledRun(t *testing.T) {
	t.Parallel()

	for name, body := range map[string]string{
		"a pushed run":    scheduledBody("completed", "failure", "push"),
		"a started run":   scheduledBody("in_progress", "", "schedule"),
		"a cancelled run": scheduledBody("completed", "cancelled", "schedule"),
		"a skipped run":   scheduledBody("completed", "skipped", "schedule"),
		"no workflow":     strings.Replace(scheduledBody("completed", "failure", "schedule"), "nightly.yml", "", 1),
		"no run":          `{"action":"completed"}`,
	} {
		assert.Nil(t, delivery("workflow_run", body).Scheduled, name)
	}
}
