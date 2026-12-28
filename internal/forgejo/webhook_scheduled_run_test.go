package forgejo_test

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
)

const scheduledSHA = "5555555555555555555555555555555555555555"

// scheduledBody is Forgejo's ActionPayload for a run: trigger_event is what
// started it, while event is what registered the schedule, usually "push".
func scheduledBody(action, status, trigger string) string {
	return `{"action":"` + action + `","prior_status":"running","run":{"id":41,"commit_sha":"` + scheduledSHA +
		`","status":"` + status + `","event":"push","trigger_event":"` + trigger + `","workflow_id":"nightly.yml",` +
		`"html_url":"https://forge.example/o/r/actions/runs/7","stopped":"2026-12-26T02:00:00Z",` +
		`"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}}`
}

func readForgejoScheduled(event, body string) *dashboard.ScheduledRun {
	h := http.Header{}
	h.Set("X-Forgejo-Event", event)

	return forgejo.ReadDelivery(h, []byte(body)).Scheduled
}

func TestReadDelivery_AScheduledRunIsRead(t *testing.T) {
	t.Parallel()

	want := dashboard.ScheduledRun{
		Forge: dashboard.ForgeForgejo, Repo: "o/r", Workflow: "nightly.yml", RunID: 41, Failed: true,
		URL: "https://forge.example/o/r/actions/runs/7", Commit: scheduledSHA,
		FinishedAt: time.Date(2026, 12, 26, 2, 0, 0, 0, time.UTC),
	}
	assert.Equal(t, &want, readForgejoScheduled("action_run_failure", scheduledBody("failure", "failure", "schedule")))

	want.Failed = false
	assert.Equal(t, &want, readForgejoScheduled("action_run_success", scheduledBody("success", "success", "schedule")))
}

func TestReadDelivery_WhatSaysNothingOfAScheduleIsNotAScheduledRun(t *testing.T) {
	t.Parallel()

	for name, body := range map[string]string{
		"a pushed run":    scheduledBody("failure", "failure", "push"),
		"a cancelled run": scheduledBody("failure", "cancelled", "schedule"),
		"a skipped run":   scheduledBody("failure", "skipped", "schedule"),
		"no workflow":     strings.Replace(scheduledBody("failure", "failure", "schedule"), "nightly.yml", "", 1),
		"no run":          `{"action":"failure"}`,
	} {
		assert.Nil(t, readForgejoScheduled("action_run_failure", body), name)
	}
}
