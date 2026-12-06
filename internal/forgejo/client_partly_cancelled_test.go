package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A newer run that was partly cancelled reads as cancelled, so it replaces no
// run. What its jobs did say still takes over from the same job of an older run
// (#5284).

// partly is a forge whose older run 11 and newer, partly cancelled run 12 hold
// the jobs named, with lint's latest status pointing at the newer run.
func partly(olderNames, olderStates, newerNames, newerStates []string) forge {
	return forge{
		statuses: []map[string]string{jobStatus("success", "ci / lint (pull_request)", 2, 0)},
		runs:     []map[string]any{ciRun(2, "cancelled", nil), ciRun(1, "failure", nil)},
		jobNames: map[int][]string{11: olderNames, 12: newerNames},
		jobs:     map[int][]string{11: olderStates, 12: newerStates},
	}
}

// lintPassedSince is the issue's case: lint failed, then passed in a newer run
// where e2e was cancelled.
func lintPassedSince() forge {
	return partly(
		[]string{"lint"}, []string{"failure"},
		[]string{"lint", "e2e"}, []string{"success", "cancelled"},
	)
}

func TestListChecks_APartlyCancelledNewerRun(t *testing.T) {
	t.Parallel()

	both := []string{"12 lint success", "12 e2e cancelled", "11 lint failure"}
	with := func(change func(*forge)) forge {
		f := lintPassedSince()
		change(&f)

		return f
	}

	tests := []struct {
		name string
		f    forge
		want []string
	}{
		{
			name: "a job that passed since is not listed as failed",
			f:    lintPassedSince(),
			want: []string{"12 lint success", "12 e2e cancelled"},
		},
		{
			name: "a job cancelled before it reported anything keeps its older result",
			f:    partly([]string{"lint"}, []string{"failure"}, []string{"lint"}, []string{"cancelled"}),
			want: []string{"12 lint cancelled", "11 lint failure"},
		},
		{
			name: "a job skipped since keeps its older failure",
			f:    partly([]string{"lint"}, []string{"failure"}, []string{"lint"}, []string{"skipped"}),
			want: []string{"12 lint skipped", "11 lint failure"},
		},
		{
			name: "an older job that did not fail stays",
			f:    partly([]string{"lint"}, []string{"cancelled"}, []string{"lint"}, []string{"success"}),
			want: []string{"12 lint success", "11 lint cancelled"},
		},
		{
			name: "a status still pointing at the older job keeps it",
			f: with(func(f *forge) {
				f.statuses = []map[string]string{jobStatus("failure", "ci / lint (pull_request)", 1, 0)}
			}),
			want: both,
		},
		{
			name: "statuses read only in part drop nothing",
			f:    with(func(f *forge) { f.partialStatus = true }),
			want: both,
		},
		{
			name: "another job passing takes nothing over",
			f:    partly([]string{"docs"}, []string{"failure"}, []string{"lint"}, []string{"success"}),
			want: []string{"12 lint success", "11 docs failure"},
		},
		{
			name: "another workflow takes nothing over",
			f: with(func(f *forge) {
				f.runs[1] = ciRun(1, "failure", map[string]any{"workflow_id": "nightly.yaml"})
			}),
			want: both,
		},
		{
			name: "another event takes nothing over",
			f: with(func(f *forge) {
				f.runs[1] = ciRun(1, "failure", map[string]any{"event": "push"})
			}),
			want: both,
		},
		{
			name: "runs with no workflow file take nothing over",
			f: with(func(f *forge) {
				f.runs = []map[string]any{
					ciRun(2, "cancelled", map[string]any{"workflow_id": ""}),
					ciRun(1, "failure", map[string]any{"workflow_id": ""}),
				}
			}),
			want: both,
		},
		{
			name: "a pass in an older run takes nothing over",
			f: with(func(f *forge) {
				f.runs = []map[string]any{
					ciRun(2, "cancelled", nil),
					ciRun(3, "cancelled", nil),
				}
				f.jobNames = map[int][]string{12: {"lint", "e2e"}, 13: {"lint"}}
				f.jobs = map[int][]string{12: {"success", "cancelled"}, 13: {"failure"}}
			}),
			want: []string{"12 lint success", "12 e2e cancelled", "13 lint failure"},
		},
		{
			name: "a run with no number is never taken over",
			f: with(func(f *forge) {
				f.runs[1] = ciRun(0, "failure", nil)
				f.jobNames = map[int][]string{10: {"lint"}, 12: {"lint", "e2e"}}
				f.jobs = map[int][]string{10: {"failure"}, 12: {"success", "cancelled"}}
			}),
			want: []string{"12 lint success", "12 e2e cancelled", "10 lint failure"},
		},
		{
			name: "a name two older jobs share is left alone",
			f: partly(
				[]string{"lint", "lint"}, []string{"success", "failure"},
				[]string{"lint"}, []string{"success"},
			),
			want: []string{"12 lint success", "11 lint success", "11 lint failure"},
		},
		{
			name: "a name two newer jobs share takes nothing over",
			f: partly(
				[]string{"lint"}, []string{"failure"},
				[]string{"lint", "lint"}, []string{"cancelled", "success"},
			),
			want: []string{"12 lint cancelled", "12 lint success", "11 lint failure"},
		},
		{
			name: "a job skipped in both runs is listed once",
			f: forge{
				statuses: []map[string]string{jobStatus("skipped", "ci / docs (pull_request)", 1, 0)},
				runs:     []map[string]any{ciRun(2, "cancelled", nil), ciRun(1, "failure", nil)},
				jobNames: map[int][]string{11: {"docs"}, 12: {"docs"}},
				jobs:     map[int][]string{11: {"skipped"}, 12: {"skipped"}},
			},
			want: []string{"12 docs skipped"},
		},
		{
			name: "a job skipped in both runs is listed once when the older was replaced",
			f: forge{
				statuses: []map[string]string{jobStatus("skipped", "ci / docs (pull_request)", 1, 0)},
				runs:     []map[string]any{ciRun(2, "success", nil), ciRun(1, "success", nil)},
				jobNames: map[int][]string{11: {"docs"}, 12: {"docs"}},
				jobs:     map[int][]string{11: {"skipped"}, 12: {"skipped"}},
			},
			want: []string{"12 docs skipped"},
		},
		{
			name: "a job that is not listed itself takes nothing over",
			f: forge{
				statuses: []map[string]string{
					jobStatus("skipped", "ci / docs (pull_request)", 1, 0),
					jobStatus("success", "ci / lint (pull_request)", 2, 1),
					jobStatus("success", "ci / e2e (pull_request)", 3, 0),
				},
				runs:     []map[string]any{ciRun(3, "success", nil), ciRun(2, "success", nil), ciRun(1, "success", nil)},
				jobNames: map[int][]string{11: {"docs"}, 12: {"docs", "lint"}, 13: {"e2e"}},
				jobs:     map[int][]string{11: {"skipped"}, 12: {"skipped", "success"}, 13: {"success"}},
			},
			want: []string{"13 e2e success", "12 lint success", "11 docs skipped"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, tt.want, tt.f.serve(t).listed(t))
		})
	}
}

func namedJob(id int, name, status string) map[string]any {
	return map[string]any{"id": id, "name": name, "status": status}
}

// partlyRerun is a failed run of the older jobs and a newer, cancelled run of
// the newer ones, with lint's latest status pointing at the newer run.
func partlyRerun(older, newer []map[string]any) *rerunServer {
	run := func(number int, status string) map[string]any {
		return map[string]any{
			"id": 10 + number, "index_in_repo": number, "status": status,
			"workflow_id": "ci.yaml", "event": "pull_request",
		}
	}
	s := &rerunServer{
		runs:     []map[string]any{run(2, "cancelled"), run(1, "failure")},
		statuses: []map[string]string{jobStatus("success", "ci / lint (pull_request)", 2, 0)},
	}
	s.jobs = map[int][]map[string]any{11: older, 12: newer}

	return s
}

func lintPassedSinceRerun() *rerunServer {
	return partlyRerun(
		[]map[string]any{namedJob(1, "lint", "failure")},
		[]map[string]any{namedJob(3, "lint", "success"), namedJob(4, "e2e", "cancelled")},
	)
}

func TestRerunFailedChecks_AJobThatPassedSinceIsNotRestarted(t *testing.T) {
	t.Parallel()
	s := lintPassedSinceRerun()
	client := s.start(t)

	probe := client.CanRerunFailedChecks(t.Context(), "alrayyes", "a", 5)
	err := client.RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, "no failed job to rerun on this pull request", dashboard.ForgeMessage(probe))
	assert.Equal(t, "no failed job to rerun on this pull request", dashboard.ForgeMessage(err))
	assert.Empty(t, s.rerunsSeen())
}

func TestRerunFailedChecks_RestartsTheJobsThatHaveNotPassedSince(t *testing.T) {
	t.Parallel()
	s := partlyRerun(
		[]map[string]any{namedJob(1, "lint", "failure"), namedJob(2, "e2e", "failure")},
		[]map[string]any{namedJob(3, "lint", "success"), namedJob(4, "e2e", "cancelled")},
	)
	client := s.start(t)

	require.NoError(t, client.CanRerunFailedChecks(t.Context(), "alrayyes", "a", 5))
	require.NoError(t, client.RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, []string{"2"}, s.rerunsSeen())
}

func TestRerunFailedChecks_APartlyCancelledRunsStatusesReadInPartDropNothing(t *testing.T) {
	t.Parallel()
	s := lintPassedSinceRerun()
	s.partialStatus = true

	require.NoError(t, s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, []string{"1"}, s.rerunsSeen())
	// Nothing can be dropped, so the runs are not compared: the cancelled run is
	// read for a failed job of its own, then the failed one to rerun it.
	assert.Equal(t, 2, s.listingsSeen())
}

// Without the statuses or the whole job lists there is no telling what passed
// since, so nothing is restarted on a guess.
func TestRerunFailedChecks_WhatPassedSinceCannotBeRead_IsAnError(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name  string
		spoil func(*rerunServer)
	}{
		{name: "the statuses", spoil: func(s *rerunServer) { s.statuses = nil }},
		{name: "the older run's jobs", spoil: func(s *rerunServer) { s.listFail = map[int]int{11: 500} }},
		{name: "the newer run's jobs", spoil: func(s *rerunServer) { s.listFail = map[int]int{12: 500} }},
		{name: "all of the newer run's jobs", spoil: func(s *rerunServer) {
			s.listBody = map[int]string{12: `{"total_count":2,"jobs":[{"id":3,"name":"lint","status":"success"}]}`}
		}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			s := lintPassedSinceRerun()
			tt.spoil(s)

			err := s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

			require.Error(t, err)
			assert.NotEqual(t, "no failed job to rerun on this pull request", dashboard.ForgeMessage(err))
			assert.Empty(t, s.rerunsSeen())
		})
	}
}

// Whether any of a replaced cancelled run with a failed job still counts is for
// the statuses to say, so without them nothing is restarted.
func TestRerunFailedChecks_AReplacedCancelledRunWithAFailedJobNeedsTheStatuses(t *testing.T) {
	t.Parallel()
	s := lintPassedSinceRerun()
	s.runs[0]["index_in_repo"] = 1
	s.runs[1]["index_in_repo"] = 2
	s.jobs[12] = []map[string]any{namedJob(3, "lint", "failure"), namedJob(4, "e2e", "cancelled")}
	s.statuses = nil

	err := s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	assert.Empty(t, s.rerunsSeen())
}

// Only a newer run can have replaced a run or taken a job over, so without one
// no status is read.
func TestRerunFailedChecks_RunsWithNoNewerOneNeedNoStatuses(t *testing.T) {
	t.Parallel()
	s := lintPassedSinceRerun()
	s.runs[0]["workflow_id"] = "nightly.yaml"
	s.statuses = nil

	require.NoError(t, s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, []string{"1"}, s.rerunsSeen())
}
