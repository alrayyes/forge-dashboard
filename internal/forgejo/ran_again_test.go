package forgejo_test

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// An event that posts no commit status leaves nothing to point at a job of an
// older run that was rerun after a newer one passed (#5305). The run's start,
// then the job's attempt and the start of that attempt, tell it apart.

// at is a time on the day of these runs.
func at(clock string) string { return "2026-09-01T" + clock + ":00Z" }

// dispatched is run number of ci.yaml, id 10 plus its number, started by
// workflow_dispatch. An empty time is one the forge doesn't send.
func dispatched(number int, status, started, stopped string) map[string]any {
	run := map[string]any{
		"id": 10 + number, "index_in_repo": number, "status": status,
		"workflow_id": "ci.yaml", "trigger_event": "workflow_dispatch",
	}
	if started != "" {
		run["started"] = at(started)
	}
	if stopped != "" {
		run["stopped"] = at(stopped)
	}

	return run
}

// attempted is a job as the one-job route answers it: its attempt, and when
// that attempt started. An empty start is a job no runner picked up.
func attempted(attempt int, started string) map[string]any {
	body := map[string]any{"attempt": attempt}
	if started != "" {
		body["steps"] = []map[string]any{{"number": 0, "name": "Set up job", "started": at(started)}}
	}

	return body
}

// rerunLater is an older run, started again at 11:00, whose job 1 failed, and a
// newer run that passed it and stopped at 10:05.
func rerunLater(job1 map[string]any) *rerunServer {
	s := &rerunServer{
		runs: []map[string]any{
			dispatched(2, "success", "10:00", "10:05"),
			dispatched(1, "failure", "11:00", "11:05"),
		},
		statuses: []map[string]string{},
	}
	named := func(id int, status string) map[string]any {
		return map[string]any{"id": id, "name": "lint", "status": status}
	}
	s.jobs = map[int][]map[string]any{11: {named(1, "failure")}, 12: {named(2, "success")}}
	s.single = map[int]map[string]any{1: job1}

	return s
}

func listedBy(t *testing.T, s *rerunServer) []string {
	t.Helper()
	checks, err := s.start(t).ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	out := make([]string, 0, len(checks))
	for _, c := range checks {
		out = append(out, fmt.Sprintf("%d %s %s", c.RunID, c.Name, c.State))
	}

	return out
}

func TestOlderRunRerunAfterANewerOnePassed(t *testing.T) {
	t.Parallel()

	kept := []string{"12 lint success", "11 lint failure"}
	left := []string{"12 lint success"}

	tests := []struct {
		name   string
		change func(s *rerunServer)
		want   []string
		reran  []string
	}{
		{
			name:  "its failed job is listed and rerun",
			want:  kept,
			reran: []string{"1"},
		},
		{
			name: "a run that started late but was never rerun stays left out",
			change: func(s *rerunServer) {
				s.single[1] = attempted(1, "11:00")
			},
			want: left,
		},
		{
			name: "a job whose own rerun came before the newer run passed stays left out",
			change: func(s *rerunServer) {
				s.single[1] = attempted(2, "09:30")
			},
			want: left,
		},
		{
			name: "a job no runner picked up stays left out",
			change: func(s *rerunServer) {
				s.single[1] = attempted(2, "")
			},
			want: left,
		},
		{
			name: "a forge with no one-job route leaves it out",
			change: func(s *rerunServer) {
				s.single = nil
			},
			want: left,
		},
		{
			name: "a newer run still going has the later word",
			change: func(s *rerunServer) {
				s.runs = append(s.runs, dispatched(3, "running", "10:30", ""))
				s.jobs[13] = []map[string]any{}
			},
			want: []string{"13 ci running"},
		},
		{
			name: "a newer run that finished after the rerun started has the later word",
			change: func(s *rerunServer) {
				s.runs[0] = dispatched(2, "success", "11:30", "11:35")
			},
			want: left,
		},
		{
			name: "a newer partly cancelled run that passed the job before the rerun takes nothing",
			change: func(s *rerunServer) {
				s.runs[0] = dispatched(2, "cancelled", "10:00", "10:05")
				s.jobs[12] = append(s.jobs[12], map[string]any{"id": 3, "name": "e2e", "status": "cancelled"})
			},
			want:  []string{"12 lint success", "12 e2e cancelled", "11 lint failure"},
			reran: []string{"1"},
		},
		{
			name: "a newer partly cancelled run that passed the job after the rerun takes it over",
			change: func(s *rerunServer) {
				s.runs[0] = dispatched(2, "cancelled", "11:30", "11:35")
				s.jobs[12] = append(s.jobs[12], map[string]any{"id": 3, "name": "e2e", "status": "cancelled"})
			},
			want: []string{"12 lint success", "12 e2e cancelled"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			setUp := func() *rerunServer {
				s := rerunLater(attempted(2, "11:00"))
				if tt.change != nil {
					tt.change(s)
				}

				return s
			}

			assert.Equal(t, tt.want, listedBy(t, setUp()))

			s := setUp()
			err := s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5)
			if tt.reran == nil {
				assert.Equal(t, "no failed job to rerun on this pull request", dashboard.ForgeMessage(err))
			} else {
				require.NoError(t, err)
			}
			assert.Equal(t, tt.reran, s.rerunsSeen())
		})
	}
}

// A run that wasn't started again since the newer one stopped costs no read.
func TestOlderRunNotStartedAgain_ReadsNoJob(t *testing.T) {
	t.Parallel()
	s := rerunLater(attempted(2, "11:00"))
	s.runs[1] = dispatched(1, "failure", "09:00", "09:05")

	assert.Equal(t, []string{"12 lint success"}, listedBy(t, s))

	assert.Equal(t, 0, s.jobReadsSeen())
	assert.Equal(t, 1, s.listingsSeen(), "the replaced run's jobs aren't listed")
}

// Forgejo moves a run's start only when a finished run is rerun. A job rerun
// inside a run still going can't be seen without reading every older run.
func TestOlderRunStillGoingWhenAJobWasRerun_StaysLeftOut(t *testing.T) {
	t.Parallel()
	s := rerunLater(attempted(2, "11:00"))
	s.runs[1] = dispatched(1, "running", "09:00", "")

	assert.Equal(t, []string{"12 lint success"}, listedBy(t, s))
	assert.Equal(t, 0, s.jobReadsSeen())
}

// A job that can't be read leaves no way to tell, so nothing is dropped or
// restarted on a guess.
func TestOlderRunRerun_UnreadableJob_IsAnError(t *testing.T) {
	t.Parallel()
	s := rerunLater(attempted(2, "11:00"))
	s.singleFail = http.StatusInternalServerError
	client := s.start(t)

	_, listErr := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	rerunErr := client.RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

	require.Error(t, listErr)
	require.Error(t, rerunErr)
	assert.Empty(t, s.rerunsSeen())
}
