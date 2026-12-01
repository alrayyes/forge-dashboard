package github_test

import (
	"net/http"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// Without a token a row counts the commit statuses beside the check runs, as
// its checks list does.
func TestFetch_NoToken_StatusesBesideCheckRuns(t *testing.T) {
	t.Parallel()

	passed := map[string]string{"status": "completed", "conclusion": "success"}
	cancelled := map[string]string{"status": "completed", "conclusion": "cancelled"}
	queued := map[string]string{"status": "queued"}

	tests := []struct {
		name     string
		run      map[string]string
		state    string
		count    int
		expected dashboard.CIStatus
	}{
		{name: "a failed status fails passing runs", run: passed, state: "failure", count: 1, expected: dashboard.CIFailure},
		{name: "a failed status fails queued runs", run: queued, state: "failure", count: 1, expected: dashboard.CIFailure},
		{name: "a failed status fails cancelled runs", run: cancelled, state: "failure", count: 1, expected: dashboard.CIFailure},
		{name: "a pending status holds passing runs", run: passed, state: "pending", count: 1, expected: dashboard.CIPending},
		{name: "a pending status holds cancelled runs", run: cancelled, state: "pending", count: 1, expected: dashboard.CIPending},
		{name: "a passed status leaves passing runs", run: passed, state: "success", count: 1, expected: dashboard.CISuccess},
		{name: "a passed status leaves queued runs", run: queued, state: "success", count: 1, expected: dashboard.CIPending},
		{name: "a passed status leaves cancelled runs", run: cancelled, state: "success", count: 1, expected: ciCancelled},
		{name: "no statuses leaves passing runs", run: passed, state: "pending", count: 0, expected: dashboard.CISuccess},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			pr := restPullRequestWith(t, []map[string]string{tc.run}, "alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{"state": tc.state, "total_count": tc.count})
			})

			assert.Equal(t, tc.expected, pr.CI)
		})
	}
}

// A failed check run settles the row, so no request is spent on the statuses.
func TestFetch_NoToken_FailedCheckRunSkipsTheStatusRead(t *testing.T) {
	t.Parallel()

	var reads atomic.Int32
	pr := restPullRequestWith(t, []map[string]string{{"status": "completed", "conclusion": "failure"}}, "alrayyes/a",
		func(w http.ResponseWriter, _ *http.Request) {
			reads.Add(1)
			writeJSON(t, w, map[string]any{"state": "success", "total_count": 1})
		})

	assert.Equal(t, dashboard.CIFailure, pr.CI)
	assert.Zero(t, reads.Load())
}

// A status read GitHub refuses leaves what the check runs say. Passing runs
// alone don't prove a commit passed, so those leave the row with no CI state.
func TestFetch_NoToken_RefusedStatusRead(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name     string
		run      map[string]string
		expected dashboard.CIStatus
	}{
		{name: "passing runs do not read passed", run: map[string]string{"status": "completed", "conclusion": "success"}, expected: dashboard.CINone},
		{name: "queued runs stay running", run: map[string]string{"status": "queued"}, expected: dashboard.CIPending},
		{name: "cancelled runs stay cancelled", run: map[string]string{"status": "completed", "conclusion": "cancelled"}, expected: ciCancelled},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			pr := restPullRequestWith(t, []map[string]string{tc.run}, "alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
				http.Error(w, `{"message":"API rate limit exceeded"}`, http.StatusForbidden)
			})

			assert.Equal(t, tc.expected, pr.CI)
		})
	}
}
