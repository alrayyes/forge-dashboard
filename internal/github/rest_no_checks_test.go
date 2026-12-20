package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
)

// restCommitCI reads the CI result of a commit over REST, as a stack member's
// checks are read: its check runs, then its commit statuses answered by status.
func restCommitCI(t *testing.T, runs []map[string]string, status http.HandlerFunc) dashboard.CIStatus {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", status)
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": runs})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	// A refused read answers no CI state beside its error, which the cases assert.
	ci, _ := github.NewClient("test-token", srv.URL).ReadStackMemberChecks(t.Context(), "alrayyes", "a", 516,
		dashboard.StackMemberState{HeadSHA: "cafef00d"})

	return ci
}

// GitHub calls a commit with no statuses "pending", so a commit
// with no check runs and no statuses must not read as a run in flight.
func TestReadStackMemberChecks_NoRunsNoStatuses(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name     string
		state    string
		count    int
		expected dashboard.CIStatus
	}{
		{name: "no statuses has no CI state", state: "pending", count: 0, expected: dashboard.CINone},
		{name: "a pending status reads pending", state: "pending", count: 1, expected: dashboard.CIPending},
		{name: "a passed status reads success", state: "success", count: 1, expected: dashboard.CISuccess},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			ci := restCommitCI(t, nil, func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{"state": tc.state, "total_count": tc.count})
			})

			assert.Equal(t, tc.expected, ci)
		})
	}
}
