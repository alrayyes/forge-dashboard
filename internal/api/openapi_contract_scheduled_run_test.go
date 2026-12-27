package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/require"
)

// Both answers of the failed jobs route have the documented shape.
func TestContract_ScheduledRunFailedJobs(t *testing.T) {
	t.Parallel()

	done := time.Date(2026, 12, 26, 2, 0, 0, 0, time.UTC)
	for name, jobs := range map[string][]dashboard.FailedJob{
		"with jobs": {{JobID: 7, Name: "test", CompletedAt: &done, Attempt: 1}},
		"with none": nil,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := newRunJobsSource()
			source.jobs = jobs
			srvURL, cookie := newScheduledRunServer(t, source)

			req, got := record(t, http.MethodGet, srvURL+"/api/v1/checks/scheduled-run?forge=github&fullName=demo-lab/portal&workflow=nightly.yml", cookie)

			require.Equal(t, http.StatusOK, got.status, string(got.body))
			validateAgainstSpec(t, req, got)
		})
	}
}
