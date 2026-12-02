package github_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// GitHub calls a commit with no statuses "pending", so without a token a row
// with no check runs and no statuses must not read as a run in flight.
func TestFetch_NoToken_NoRunsNoStatuses(t *testing.T) {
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

			pr := restPullRequestWith(t, nil, "alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{"state": tc.state, "total_count": tc.count})
			})

			assert.Equal(t, tc.expected, pr.CI)
		})
	}
}
