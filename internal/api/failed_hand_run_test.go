package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type byHandOfFailure struct {
	LastRunByHand *struct {
		Status     string     `json:"status"`
		URL        string     `json:"url"`
		Branch     string     `json:"branch"`
		FinishedAt *time.Time `json:"finishedAt"`
	} `json:"lastRunByHand"`
}

// handRunAt is a run by hand on the default branch made at at.
func handRunAt(at time.Time) *dashboard.ScheduleRun {
	return &dashboard.ScheduleRun{
		ID: 90, Status: dashboard.ScheduleRunSuccess, URL: "https://github.com/demo-lab/portal/actions/runs/90",
		Branch: "main", CreatedAt: at, StartedAt: at, FinishedAt: at.Add(time.Minute),
	}
}

func (s *scheduledServer) failedByHand() []byHandOfFailure {
	s.t.Helper()
	req, got := record(s.t, http.MethodGet, s.url+"/api/v1/main-branches", s.cookie)
	require.Equal(s.t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(s.t, req, got)
	var body struct {
		Branches []struct {
			ScheduledFailures []byHandOfFailure `json:"scheduledFailures"`
		} `json:"branches"`
	}
	require.NoError(s.t, json.Unmarshal(got.body, &body))
	require.Len(s.t, body.Branches, 1)

	return body.Branches[0].ScheduledFailures
}

func (s *scheduledServer) workflowByHand() byHandOfFailure {
	s.t.Helper()
	req, got := record(s.t, http.MethodGet, s.url+"/api/v1/scheduled-workflows", s.cookie)
	require.Equal(s.t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(s.t, req, got)
	var body struct {
		Workflows []byHandOfFailure `json:"workflows"`
	}
	require.NoError(s.t, json.Unmarshal(got.body, &body))
	require.Len(s.t, body.Workflows, 1)

	return body.Workflows[0]
}

// scheduled stores nightly.yml with its newest run by hand.
func (s *scheduledServer) scheduled(last, hand *dashboard.ScheduleRun) {
	s.t.Helper()
	s.failures()
	seedHandRun(s.t, s.store, dashboard.ForgeGitHub, "demo-lab/portal",
		dashboard.WorkflowSchedule{File: "nightly.yml", State: dashboard.WorkflowActive, Dispatchable: true}, last, hand)
}

// The delivered failure finishes at 02:41 on 2026-12-26.
func TestScheduledFailure_SaysWhatARunByHandSinceDid(t *testing.T) {
	t.Parallel()
	failedAt := time.Date(2026, time.December, 26, 2, 41, 0, 0, time.UTC)

	for name, tt := range map[string]struct {
		hand *dashboard.ScheduleRun
		want bool
	}{
		"made after the failure":  {hand: handRunAt(failedAt.Add(time.Hour)), want: true},
		"made before the failure": {hand: handRunAt(failedAt.Add(-time.Hour))},
		"none":                    {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newScheduledServer(t)
			s.scheduled(ranAt(scheduleDay(11, 0)), tt.hand)
			s.finished("41", "failure")

			got := s.failedByHand()
			require.Len(t, got, 1, "the line stays")

			row := s.workflowByHand()
			if !tt.want {
				assert.Nil(t, got[0].LastRunByHand)
				assert.Nil(t, row.LastRunByHand)

				return
			}
			require.NotNil(t, got[0].LastRunByHand)
			assert.Equal(t, "success", got[0].LastRunByHand.Status)
			assert.Equal(t, "main", got[0].LastRunByHand.Branch)
			assert.Equal(t, tt.hand.URL, got[0].LastRunByHand.URL)
			require.NotNil(t, got[0].LastRunByHand.FinishedAt)
			require.NotNil(t, row.LastRunByHand)
			assert.Equal(t, tt.hand.URL, row.LastRunByHand.URL)
		})
	}
}

// A failure no delivery reported is known from the read of the last run.
func TestScheduledWorkflows_SaysARunByHandPassedSinceAReadFailure(t *testing.T) {
	t.Parallel()
	failed := ranAt(scheduleDay(11, 0))
	failed.Status, failed.FinishedAt = dashboard.ScheduleRunFailure, scheduleDay(11, 5)
	s := newScheduledServer(t)
	s.scheduled(failed, handRunAt(scheduleDay(11, 10)))

	require.NotNil(t, s.workflowByHand().LastRunByHand)
}

func TestScheduledFailure_ALaterScheduledPassStillClearsIt(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.scheduled(ranAt(scheduleDay(11, 0)), handRunAt(time.Date(2026, time.December, 26, 3, 0, 0, 0, time.UTC)))
	s.finished("41", "failure")
	s.finished("46", "success")

	assert.Empty(t, s.failures())
	assert.Nil(t, s.workflowByHand().LastRunByHand)
}
