package api_test

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var missedSince = time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)

type listedMissed struct {
	listedNeedsYou
	Workflow   string     `json:"workflow"`
	Name       string     `json:"name"`
	URL        string     `json:"url"`
	LastRunAt  *time.Time `json:"lastRunAt"`
	LastRunURL *string    `json:"lastRunUrl"`
	FirstDueAt time.Time  `json:"firstDueAt"`
	DueCount   int        `json:"dueCount"`
	State      string     `json:"state"`
	RunByHand  struct {
		Available bool   `json:"available"`
		Code      string `json:"code"`
		Reason    string `json:"reason"`
	} `json:"runByHand"`
	LastRunByHand *struct {
		ID     int64  `json:"id"`
		Status string `json:"status"`
	} `json:"lastRunByHand"`
}

// schedule keeps nightly.yml, due at 02:00 every day since missedSince.
func (s *scheduledServer) schedule(state dashboard.WorkflowState, dispatchable bool) {
	s.t.Helper()
	require.NoError(s.t, s.store.SaveWorkflowSchedules(s.t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "h",
		[]dashboard.WorkflowSchedule{{
			File: "nightly.yml", Name: "Nightly tests", URL: "https://github.com/demo-lab/portal/actions/workflows/nightly.yml",
			Schedules: []dashboard.CronLine{{Cron: "0 2 * * *"}}, State: state, Dispatchable: dispatchable,
		}}, missedSince))
}

// lastRead keeps that the forge, asked at readAt, had run id made at made as
// the newest one. No id is no run.
func (s *scheduledServer) lastRead(id int64, made, readAt time.Time) {
	s.t.Helper()
	var run *dashboard.ScheduleRun
	if id != 0 {
		run = &dashboard.ScheduleRun{
			ID: id, Status: dashboard.ScheduleRunSuccess, CreatedAt: made, StartedAt: made,
			URL: "https://github.com/demo-lab/portal/actions/runs/" + strconv.FormatInt(id, 10),
		}
	}
	require.NoError(s.t, s.store.SaveScheduledLastRun(s.t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "nightly.yml", run, readAt))
}

func (s *scheduledServer) missed() []listedMissed {
	s.t.Helper()
	req, got := record(s.t, http.MethodGet, s.url+"/api/v1/main-branches", s.cookie)
	require.Equal(s.t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(s.t, req, got)
	var body struct {
		Branches []struct {
			MissedSchedules []listedMissed `json:"missedSchedules"`
		} `json:"branches"`
	}
	require.NoError(s.t, json.Unmarshal(got.body, &body))
	require.Len(s.t, body.Branches, 1)

	return body.Branches[0].MissedSchedules
}

func day(d, hour int) time.Time { return time.Date(2026, 12, d, hour, 0, 0, 0, time.UTC) }

func demoHide(kind, id string) string {
	return strings.Replace(needsYouBody(kind, "github", id, 0), "o/r", "demo-lab/portal", 1)
}

func missedHide(id string) string { return demoHide("missedSchedule", id) }

// The line carries the run by hand, so the page can tell a new one from it
// (#9147). The same runs count as on the scheduled-workflows row.
func TestMainBranches_AMissedRunCarriesItsRunByHand(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.missed()
	s.schedule(dashboard.WorkflowActive, true)
	s.lastRead(41, day(21, 2), day(23, 9))
	byHand := func(at time.Time) {
		require.NoError(t, s.store.SaveScheduledHandRun(t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "nightly.yml",
			&dashboard.ScheduleRun{ID: 9, Status: dashboard.ScheduleRunFailure, Branch: "main", URL: "https://github.com/demo-lab/portal/actions/runs/9", CreatedAt: at}))
	}

	assert.Nil(t, s.missed()[0].LastRunByHand, "none read")

	byHand(day(21, 3))
	assert.Nil(t, s.missed()[0].LastRunByHand, "from before the miss")

	byHand(day(22, 3))
	got := s.missed()[0].LastRunByHand
	require.NotNil(t, got)
	assert.EqualValues(t, 9, got.ID)
	assert.Equal(t, "failure", got.Status)
}

// handRun keeps the newest run by hand of nightly.yml.
func (s *scheduledServer) handRun(status dashboard.ScheduleRunStatus, branch string, at time.Time) {
	s.t.Helper()
	require.NoError(s.t, s.store.SaveScheduledHandRun(s.t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "nightly.yml",
		&dashboard.ScheduleRun{ID: 9, Status: status, Branch: branch, URL: "https://github.com/demo-lab/portal/actions/runs/9", CreatedAt: at}))
}

// Missed at day 22, with a run by hand since or before (#9268).
func TestMainBranches_OnlyAPassingRunByHandSinceTheMissDropsTheLine(t *testing.T) {
	t.Parallel()
	for name, tt := range map[string]struct {
		status dashboard.ScheduleRunStatus
		branch string
		at     time.Time
		listed int
	}{
		"passed since the miss": {dashboard.ScheduleRunSuccess, "main", day(22, 3), 0},
		"failed":                {dashboard.ScheduleRunFailure, "main", day(22, 3), 1},
		"running":               {dashboard.ScheduleRunRunning, "main", day(22, 3), 1},
		"cancelled":             {dashboard.ScheduleRunCancelled, "main", day(22, 3), 1},
		"passed before":         {dashboard.ScheduleRunSuccess, "main", day(21, 3), 1},
		// One kept without a branch may not be of the default branch.
		"passed on no known branch": {dashboard.ScheduleRunSuccess, "", day(22, 3), 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newScheduledServer(t)
			s.missed()
			s.schedule(dashboard.WorkflowActive, true)
			s.lastRead(41, day(21, 2), day(23, 9))
			s.handRun(tt.status, tt.branch, tt.at)

			assert.Len(t, s.missed(), tt.listed)
			waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: tt.listed, Urgent: 0, Unread: []string{}})
		})
	}
}

// The schedule has still not fired, so the tab goes on saying so, and a miss
// after the next scheduled run is its own.
func TestMainBranches_ARunByHandDoesNotEndTheMissOrCoverALaterOne(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.missed()
	s.schedule(dashboard.WorkflowActive, true)
	s.lastRead(41, day(21, 2), day(23, 9))
	s.handRun(dashboard.ScheduleRunSuccess, "main", day(22, 3))

	require.Empty(t, s.missed())
	_, tab := record(t, http.MethodGet, s.url+"/api/v1/scheduled-workflows", s.cookie)
	assert.Contains(t, string(tab.body), `"missed":{`)
	row := s.workflowByHand()
	require.NotNil(t, row.LastRunByHand)
	assert.Equal(t, "success", row.LastRunByHand.Status)

	s.lastRead(42, day(24, 2), day(26, 9))
	got := s.missed()
	require.Len(t, got, 1)
	assert.Equal(t, day(25, 2), got[0].FirstDueAt)
}

// keep is a read at at that found nightly.yml in state, with cron as its line.
func (s *scheduledServer) keep(state dashboard.WorkflowState, cron string, at time.Time) {
	s.t.Helper()
	require.NoError(s.t, s.store.SaveWorkflowSchedules(s.t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "h",
		[]dashboard.WorkflowSchedule{{
			File: "nightly.yml", Name: "Nightly tests", URL: "https://github.com/demo-lab/portal/actions/workflows/nightly.yml",
			Schedules: []dashboard.CronLine{{Cron: cron}}, State: state, Dispatchable: true,
		}}, at))
}

func TestMainBranches_ListAMissedScheduledRun(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.missed()
	s.schedule(dashboard.WorkflowStateUnknown, true)
	s.lastRead(41, day(21, 2), day(23, 9))

	got := s.missed()
	require.Len(t, got, 1)
	line := got[0]
	assert.Equal(t, "nightly.yml", line.Workflow)
	assert.Equal(t, "Nightly tests", line.Name)
	assert.Equal(t, "https://github.com/demo-lab/portal/actions/workflows/nightly.yml", line.URL)
	assert.Equal(t, "unknown", line.State)
	require.NotNil(t, line.LastRunAt)
	assert.Equal(t, day(21, 2), *line.LastRunAt)
	require.NotNil(t, line.LastRunURL)
	assert.Equal(t, "https://github.com/demo-lab/portal/actions/runs/41", *line.LastRunURL)
	assert.Equal(t, day(22, 2), line.FirstDueAt)
	assert.Equal(t, 2, line.DueCount)
	assert.Equal(t, "nightly.yml@41", line.HideID)
	assert.True(t, line.RunByHand.Available)
	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 1, Urgent: 0, Unread: []string{}})
}

func TestMainBranches_AMissedWorkflowThatCannotBeRunByHandSaysWhy(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.missed()
	s.schedule(dashboard.WorkflowActive, false)
	s.lastRead(0, time.Time{}, day(23, 9))

	got := s.missed()
	require.Len(t, got, 1)
	assert.Nil(t, got[0].LastRunAt)
	assert.Nil(t, got[0].LastRunURL)
	assert.False(t, got[0].RunByHand.Available)
	assert.Equal(t, "no_dispatch", got[0].RunByHand.Code)
	assert.NotEmpty(t, got[0].RunByHand.Reason)
}

func TestNeedsYouHide_AMissedRunStaysHiddenUntilTheNextRunStarts(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.missed()
	s.schedule(dashboard.WorkflowActive, true)
	s.lastRead(41, day(21, 2), day(23, 9))

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", missedHide("nightly.yml@41")))
	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 0, Urgent: 0, Unread: []string{}})

	// Later due times in the same gap, and a forge that has since dropped the
	// run from its history, are the same miss.
	for _, read := range []func(){
		func() { s.lastRead(41, day(21, 2), day(26, 9)) },
		func() { s.lastRead(0, time.Time{}, day(27, 9)) },
	} {
		read()
		got := s.missed()
		require.Len(t, got, 1)
		assert.True(t, got[0].Hidden)
		assert.Equal(t, "nightly.yml@41", got[0].HideID)
	}

	s.lastRead(42, day(28, 2), day(28, 3))
	assert.Empty(t, s.missed(), "a run started")

	s.lastRead(42, day(28, 2), day(30, 9))
	again := s.missed()
	require.Len(t, again, 1)
	assert.Equal(t, "nightly.yml@42", again[0].HideID)
	assert.False(t, again[0].Hidden)
}

func TestMainBranches_AScheduledFailureNamesTheWorkflow(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.failures()
	s.finished("41", "failure")

	name := func() string {
		_, got := record(t, http.MethodGet, s.url+"/api/v1/main-branches", s.cookie)
		var body struct {
			Branches []struct {
				ScheduledFailures []struct {
					Name string `json:"name"`
				} `json:"scheduledFailures"`
			} `json:"branches"`
		}
		require.NoError(t, json.Unmarshal(got.body, &body))
		require.Len(t, body.Branches, 1)
		require.Len(t, body.Branches[0].ScheduledFailures, 1)

		return body.Branches[0].ScheduledFailures[0].Name
	}
	assert.Equal(t, "nightly.yml", name(), "the file while the workflow is not read")

	s.schedule(dashboard.WorkflowActive, true)
	assert.Equal(t, "Nightly tests", name())
}
